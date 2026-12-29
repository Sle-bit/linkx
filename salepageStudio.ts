import {
  SalepageTemplate,
  SalepageBlock,
  CustomerOrder,
  PixelEventLog,
  QuickLinksBlock,
  VideoBlock,
  HeroBlock,
  FloatingBarBlock,
} from './types';
import { TEMPLATES, THEME_PRESETS } from './templates';
import { pixelTracker, FACEBOOK_STANDARD_EVENTS, isStandardFacebookEvent } from './pixelTracker';
import { generateExportHtml } from './exportHtml';
import { renderResponsiveMediaBlock, renderInlineMedia, detectMediaKind, sanitizeMediaUrl, normalizeUserUrl } from './mediaHelper';
import { auth, db, isVerifiedAdmin, handleFirestoreError, OperationType } from './firebase';
import { collection, onSnapshot, doc, setDoc, query, limit } from 'firebase/firestore';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';

const REFERENCE_GIF_PATH =
  '/assets/aistudio/Edit_image_and_create_animation_1678a83e-ezgif.com-video-to-gif-converter_f3523f9f.gif';

const SETTINGS_STORAGE_KEY = 'xlinkx_studio_saved_settings_v1';

export class SalepageStudio {
  private container: HTMLElement;
  private activeView: 'home' | 'editor' | 'auth' = 'home';
  private authReady: boolean = false;
  private authMode: 'login' | 'register' = 'login';
  private authBusy: boolean = false;
  private authError: string | null = null;
  private authSuccess: string | null = null;
  private authEmailDraft: string = '';
  private showAuthPassword: boolean = false;
  private pendingAuthTarget: {
    view: 'editor';
    tab: 'templates' | 'blocks' | 'pixel' | 'orders';
    blockId?: string;
  } | null = null;
  private heroStageMode: 'interactive' | 'gif' = 'interactive';
  private currentTemplateIndex: number = 0;
  private activeThemeId: string = THEME_PRESETS[0].id;
  private activeTemplate: SalepageTemplate;
  private selectedBlockId: string | null = null;
  private activeSidebarTab: 'templates' | 'blocks' | 'pixel' | 'orders' = 'templates';
  private currentDevice: 'mobile' | 'tablet' | 'desktop' = 'mobile';
  private isPreviewMode: boolean = false;
  private quickDropdownOpen: boolean = false;
  private draggedBlockIndex: number | null = null;
  private mediaObjectUrls: string[] = [];
  private justSaved: boolean = false;
  private saveFeedbackTimer?: number;
  private lastSavedAt: string | null = null;
  private pageDomain: string = 'xlinkx.click';
  private pageSlug: string = 'newpro';
  private profileImageUrl: string = '';
  private copiedAdLink: boolean = false;
  private copyLinkTimer?: number;
  private collapsedPixelCards: Set<string> = new Set();
  private collapsedRightSections: Set<string> = new Set();
  private boundOutsideClick = (e: MouseEvent) => {
    if (!this.quickDropdownOpen) return;
    const menu = document.getElementById('quickNavDropdownWrap');
    if (menu && !menu.contains(e.target as Node)) {
      this.quickDropdownOpen = false;
      this.render();
    }
  };
  private orders: CustomerOrder[] = [
    {
      id: 'ORD-1001',
      customerName: 'คุณวราภรณ์ สุขสวัสดิ์',
      phone: '081-445-6789',
      address: '128/45 ม.3 ต.ในเมือง อ.เมือง จ.ขอนแก่น 40000',
      packageName: 'ชุดขายดี 2 แถม 1',
      amount: 890,
      paymentMethod: 'COD',
      status: 'confirmed',
      timestamp: '10 นาทีที่แล้ว',
    },
    {
      id: 'ORD-1002',
      customerName: 'คุณธนภัทร รัตนเวช',
      phone: '089-998-1122',
      address: '99/12 คอนโดไอดีโอ สุขุมวิท แขวงคลองเตย เขตคลองเตย กทม. 10110',
      packageName: 'ชุดคุ้มสุด 3 แถม 2',
      amount: 1290,
      paymentMethod: 'COD',
      status: 'pending',
      timestamp: '25 นาทีที่แล้ว',
    },
    {
      id: 'ORD-1003',
      customerName: 'คุณกิตติศักดิ์ เจริญพร',
      phone: '095-234-8899',
      address: '55/3 ถ.ช้างคลาน ต.ช้างคลาน อ.เมือง จ.เชียงใหม่ 50100',
      packageName: 'ชุดทดลอง 1 เซ็ต',
      amount: 490,
      paymentMethod: 'COD',
      status: 'confirmed',
      timestamp: '1 ชั่วโมงที่แล้ว',
    },
  ];

  private currentUser: User | null = null;
  private unsubscribePixel?: () => void;
  private unsubscribeOrders?: () => void;
  private ordersListenerSeq: number = 0;
  private unsubscribeAuth?: () => void;
  private countdownInterval?: number;

  constructor(container: HTMLElement) {
    this.container = container;
    this.activeTemplate = JSON.parse(JSON.stringify(TEMPLATES[0]));
    this.activeThemeId = this.activeTemplate.theme.id || THEME_PRESETS[0].id;
    this.loadSavedSettings();
    this.init();
  }

  private async startOrdersListener(user?: User | null) {
    this.stopOrdersListener();
    const targetUser = user ?? auth.currentUser;
    if (!isVerifiedAdmin(targetUser) || !targetUser) return;

    const seq = ++this.ordersListenerSeq;
    try {
      await targetUser.getIdToken();
    } catch (err) {
      console.warn('Could not refresh auth token before syncing orders:', err);
      return;
    }

    if (seq !== this.ordersListenerSeq || !isVerifiedAdmin(auth.currentUser)) {
      return;
    }

    const ordersPath = 'orders';
    const ordersQuery = query(collection(db, ordersPath), limit(50));
    this.unsubscribeOrders = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const remoteOrders: CustomerOrder[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as CustomerOrder;
          if (data.id && data.customerName) {
            remoteOrders.push(data);
          }
        });
        if (remoteOrders.length > 0) {
          const existingIds = new Set(remoteOrders.map((o) => o.id));
          this.orders = [...remoteOrders, ...this.orders.filter((o) => !existingIds.has(o.id))];
          if (this.activeView === 'editor' && this.activeSidebarTab === 'orders') {
            this.render();
          }
        }
      },
      (error) => {
        this.stopOrdersListener();
        try {
          handleFirestoreError(error, OperationType.LIST, ordersPath);
        } catch {
          // Structured error already logged by handleFirestoreError; keep UI usable
        }
      }
    );
  }

  private stopOrdersListener() {
    this.ordersListenerSeq++;
    if (this.unsubscribeOrders) {
      this.unsubscribeOrders();
      this.unsubscribeOrders = undefined;
    }
  }

  private mapFirebaseAuthError(error: unknown): string {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    switch (code) {
      case 'auth/popup-closed-by-user':
        return 'ปิดหน้าต่างยืนยันตัวตน Google ก่อนเสร็จสิ้น กรุณาลองใหม่อีกครั้ง';
      case 'auth/popup-blocked':
        return 'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตป๊อปอัปแล้วลองอีกครั้ง';
      case 'auth/unauthorized-domain':
        return 'โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase Authentication กรุณาเพิ่มโดเมนในคอนโซล';
      case 'auth/invalid-email':
        return 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบข้อมูลแล้วลองใหม่';
      case 'auth/email-already-in-use':
        return 'อีเมลนี้ถูกใช้งานแล้ว กรุณาสลับไปหน้าเข้าสู่ระบบ หรือใช้ Google';
      case 'auth/weak-password':
        return 'รหัสผ่านควรมีอย่างน้อย 6 ตัวอักษรเพื่อความปลอดภัย';
      case 'auth/too-many-requests':
        return 'มีการลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่';
      case 'auth/operation-not-allowed':
        return 'ยังไม่เปิดใช้งานเข้าสู่ระบบด้วยอีเมล/รหัสผ่านใน Firebase Console กรุณาเข้าสู่ระบบด้วย Google แทน หรือเปิด Email/Password Provider ในคอนโซล';
      default:
        return 'ไม่สามารถยืนยันตัวตนได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่อีกครั้ง';
    }
  }

  private completeAuthNavigation(user: User) {
    const target = this.pendingAuthTarget;
    this.pendingAuthTarget = null;
    this.authError = null;
    this.authSuccess = null;
    this.authBusy = false;
    if (target) {
      this.activeView = target.view;
      this.activeSidebarTab = target.tab;
      if (target.blockId) {
        this.selectedBlockId = target.blockId;
        this.collapsedRightSections.delete('blockInspector');
      }
    } else if (this.activeView === 'auth') {
      this.activeView = 'editor';
      this.activeSidebarTab = 'blocks';
    }
    const label = user.displayName || user.email || 'สมาชิก';
    this.showNoticeToast(`เข้าสู่ระบบสำเร็จ: ${label}`);
  }

  public setAuthMode(mode: 'login' | 'register') {
    this.authMode = mode;
    this.authError = null;
    this.authSuccess = null;
    this.render();
  }

  public updateAuthEmailDraft(value: string) {
    this.authEmailDraft = value;
  }

  public toggleAuthPasswordVisibility() {
    this.showAuthPassword = !this.showAuthPassword;
    const pwdEl = document.getElementById('authPasswordInput') as HTMLInputElement | null;
    const cfmEl = document.getElementById('authConfirmInput') as HTMLInputElement | null;
    const iconEl = document.getElementById('authPasswordEyeIcon');
    const nextType = this.showAuthPassword ? 'text' : 'password';
    if (pwdEl) pwdEl.type = nextType;
    if (cfmEl) cfmEl.type = nextType;
    if (iconEl) {
      iconEl.className = `fa-regular ${this.showAuthPassword ? 'fa-eye-slash' : 'fa-eye'}`;
    }
  }

  public async signInWithGoogle() {
    if (this.authBusy) return;
    this.authBusy = true;
    this.authError = null;
    this.authSuccess = null;
    this.render();
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      this.currentUser = cred.user;
      this.completeAuthNavigation(cred.user);
    } catch (error) {
      console.error('Google sign-in failed:', error);
      this.authError = this.mapFirebaseAuthError(error);
      this.showNoticeToast(this.authError, 'error');
    } finally {
      this.authBusy = false;
      this.render();
    }
  }

  public async submitAuthForm(form: HTMLFormElement) {
    if (this.authBusy) return;
    const emailInput = form.elements.namedItem('authEmail') as HTMLInputElement | null;
    const passwordInput = form.elements.namedItem('authPassword') as HTMLInputElement | null;
    const confirmInput = form.elements.namedItem('authConfirmPassword') as HTMLInputElement | null;

    const email = (emailInput?.value || '').trim().toLowerCase();
    const password = passwordInput?.value || '';
    const confirmPassword = confirmInput?.value || '';

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      this.authError = 'กรุณากรอกอีเมลให้ถูกต้อง';
      this.render();
      return;
    }
    if (password.length < 6) {
      this.authError = 'รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร';
      this.render();
      return;
    }
    if (this.authMode === 'register' && password !== confirmPassword) {
      this.authError = 'รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน';
      this.render();
      return;
    }

    this.authBusy = true;
    this.authError = null;
    this.authSuccess = null;
    this.render();

    try {
      if (this.authMode === 'login') {
        const cred = await signInWithEmailAndPassword(auth, email, password);
        this.currentUser = cred.user;
        this.completeAuthNavigation(cred.user);
      } else {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        this.currentUser = cred.user;
        try {
          await sendEmailVerification(cred.user);
          this.showNoticeToast('สมัครสมาชิกสำเร็จ ส่งลิงก์ยืนยันตัวตนไปยังอีเมลของคุณแล้ว');
        } catch {
          // Proceed even if verification email rate-limited
        }
        this.completeAuthNavigation(cred.user);
      }
    } catch (error) {
      console.error('Email auth failed:', error);
      this.authError = this.mapFirebaseAuthError(error);
    } finally {
      this.authBusy = false;
      this.render();
    }
  }

  public async sendAuthPasswordReset() {
    if (this.authBusy) return;
    const emailInput = document.getElementById('authEmailInput') as HTMLInputElement | null;
    const email = (emailInput?.value || this.authEmailDraft || '').trim().toLowerCase();
    this.authEmailDraft = email;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      this.authError = 'กรุณากรอกอีเมลของคุณในช่องด้านบนก่อนกดกู้คืนรหัสผ่าน';
      this.render();
      return;
    }
    this.authBusy = true;
    this.authError = null;
    this.authSuccess = null;
    this.render();
    try {
      await sendPasswordResetEmail(auth, email);
      this.authSuccess = `ส่งลิงก์รีเซ็ตรหัสผ่านไปยัง ${email} เรียบร้อยแล้ว กรุณาตรวจสอบกล่องจดหมาย`;
    } catch (error) {
      console.error('Password reset failed:', error);
      this.authError = this.mapFirebaseAuthError(error);
    } finally {
      this.authBusy = false;
      this.render();
    }
  }

  public async signOutUser() {
    try {
      await signOut(auth);
      this.currentUser = null;
      this.pendingAuthTarget = null;
      if (this.activeView === 'editor') {
        this.activeView = 'home';
      }
      this.quickDropdownOpen = false;
      this.showNoticeToast('ออกจากระบบเรียบร้อยแล้ว');
      this.render();
    } catch (error) {
      console.error('Sign-out failed:', error);
    }
  }

  private init() {
    this.unsubscribePixel = pixelTracker.subscribe(() => {
      this.updatePixelCountersUI();
      this.updatePixelLogsUI();
    });

    pixelTracker.setToastListener((log) => {
      this.showPixelEventToast(log);
    });

    this.unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      this.currentUser = user;
      this.authReady = true;
      if (isVerifiedAdmin(user)) {
        this.startOrdersListener(user).catch((err) => {
          console.warn('Could not start orders sync:', err);
        });
        pixelTracker.loadConfigFromFirestore().catch((err) => {
          console.warn('Could not load saved pixel config:', err);
        });
      } else {
        this.stopOrdersListener();
      }
      if (!user && this.activeView === 'editor') {
        this.activeView = 'auth';
      }
      this.render();
    });

    this.render();
    this.startCountdownTimer();
  }

  private startCountdownTimer() {
    if (this.countdownInterval) clearInterval(this.countdownInterval);
    this.countdownInterval = window.setInterval(() => {
      const hoursEl = document.getElementById('live-cd-h');
      const minsEl = document.getElementById('live-cd-m');
      const secsEl = document.getElementById('live-cd-s');
      if (hoursEl && minsEl && secsEl) {
        let s = parseInt(secsEl.innerText || '45', 10);
        let m = parseInt(minsEl.innerText || '38', 10);
        let h = parseInt(hoursEl.innerText || '2', 10);

        s--;
        if (s < 0) {
          s = 59;
          m--;
          if (m < 0) {
            m = 59;
            h = Math.max(0, h - 1);
          }
        }
        hoursEl.innerText = String(h).padStart(2, '0');
        minsEl.innerText = String(m).padStart(2, '0');
        secsEl.innerText = String(s).padStart(2, '0');
      }
    }, 1000);
  }

  private escapeAttr(value: string | undefined): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  public render() {
    this.container.innerHTML = `
      <div class="flex flex-col h-screen w-screen bg-[#070303] text-[#fafafa] font-sans overflow-hidden">
        ${this.renderTopNav()}

        ${
          this.activeView === 'home'
            ? this.renderHomeLanding()
            : this.activeView === 'auth'
              ? this.renderAuthPage()
              : this.renderEditorWorkspace()
        }

        <!-- Floating Notification Toast Stack -->
        <div id="pixelToastContainer" class="fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none"></div>

        <!-- Export Modal -->
        <div id="exportModal" class="hidden fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"></div>

        <!-- Order Success Modal -->
        <div id="orderSuccessModal" class="hidden fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"></div>
      </div>
    `;

    this.attachEventListeners();
  }

  /* Enhanced 3-zone Top Bar with Active State Badge, Glowing Hover & Quick Page Dropdown */
  private renderTopNav(): string {
    const isHome = this.activeView === 'home';
    const isAuth = this.activeView === 'auth';
    const activePageLabel = isHome
      ? 'หน้าหลัก'
      : isAuth
        ? this.authMode === 'register'
          ? 'สมัครสมาชิก'
          : 'เข้าสู่ระบบ'
        : this.activeSidebarTab === 'blocks'
          ? 'บล็อก/ลอย'
          : this.activeSidebarTab === 'templates'
            ? '6 ธีม'
            : this.activeSidebarTab === 'pixel'
              ? 'Pixel 3'
              : 'ออเดอร์';
    const activeBadgeText = isHome
      ? 'Live'
      : isAuth
        ? 'Auth'
        : this.activeSidebarTab === 'blocks'
          ? `${this.activeTemplate.blocks.length}`
          : this.activeSidebarTab === 'templates'
            ? `${TEMPLATES.length}`
            : this.activeSidebarTab === 'pixel'
              ? `${pixelTracker.getActivePlatforms().length}`
              : `${this.orders.length}`;

    return `
      <header class="h-16 bg-[#0b0404]/95 backdrop-blur-md border-b border-white/[0.08] px-6 flex items-center justify-between gap-6 shrink-0 z-40 relative">
        <!-- Zone 1: Single text wordmark -->
        <button onclick="window.salepageStudio.openView('home')" class="text-lg font-extrabold tracking-tight font-heading text-white whitespace-nowrap shrink-0 hover:text-[#ff4242] transition-colors">
          XLINKX <span class="text-[#e51919]">Studio</span>
        </button>

        <!-- Zone 2: Quick Navigation Links + Enhanced Glowing Dropdown Switcher Button -->
        <nav class="flex items-center gap-4 lg:gap-6 text-sm font-medium text-[#b0a4a4]">
          <button onclick="window.salepageStudio.openView('home')" class="hidden lg:inline-block whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${isHome ? 'text-white border-[#e51919]' : 'border-transparent hover:text-white'}">
            หน้าหลัก
          </button>
          <button onclick="window.salepageStudio.openEditorTab('blocks')" class="hidden lg:inline-block whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${!isHome && this.activeSidebarTab === 'blocks' ? 'text-white border-[#e51919]' : 'border-transparent hover:text-white'}">
            ตัวแก้ไข
          </button>
          <button onclick="window.salepageStudio.openEditorTab('templates')" class="hidden lg:inline-block whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${!isHome && this.activeSidebarTab === 'templates' ? 'text-white border-[#e51919]' : 'border-transparent hover:text-white'}">
            6 ธีมและเทมเพลต
          </button>
          <button onclick="window.salepageStudio.openEditorTab('pixel')" class="hidden lg:inline-block whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${!isHome && this.activeSidebarTab === 'pixel' ? 'text-white border-[#e51919]' : 'border-transparent hover:text-white'}">
            Pixel 3 แพลตฟอร์ม
          </button>

          <!-- Enhanced Navigation Header Button with Active Badge, Glowing Hover & Quick Dropdown -->
          <div id="quickNavDropdownWrap" class="relative shrink-0">
            <button
              type="button"
              id="btnQuickNavDropdown"
              onclick="window.salepageStudio.toggleQuickDropdown()"
              aria-haspopup="menu"
              aria-expanded="${this.quickDropdownOpen}"
              class="header-nav-glow ${this.quickDropdownOpen ? 'is-open' : ''} px-3.5 py-2 rounded-xl border border-white/15 bg-[#160909] text-white text-xs font-semibold whitespace-nowrap flex items-center gap-2.5"
            >
              <span class="w-2 h-2 rounded-full bg-[#ff2a2a] shrink-0 shadow-[0_0_8px_rgba(255,42,42,0.9)]"></span>
              <span>${activePageLabel}</span>
              <span class="px-1.5 py-0.5 rounded-md bg-[#e51919]/25 text-[#ff8585] font-mono tabular-nums text-[10px] leading-none border border-[#e51919]/40">
                ${activeBadgeText}
              </span>
              <i class="fa-solid fa-chevron-down text-[10px] text-[#b0a4a4] transition-transform duration-200 ${this.quickDropdownOpen ? 'rotate-180 text-white' : ''}"></i>
            </button>

            ${
              this.quickDropdownOpen
                ? `
              <div
                role="menu"
                class="quick-dropdown-panel absolute right-0 md:left-1/2 md:-translate-x-1/2 top-full mt-2.5 w-64 rounded-2xl bg-[#110707]/98 backdrop-blur-xl border border-[#e51919]/35 shadow-[0_20px_50px_rgba(0,0,0,0.85),0_0_30px_rgba(229,25,25,0.2)] p-2 z-50 text-left"
              >
                <div class="px-2.5 py-1.5 text-[11px] font-medium text-[#a89c9c] border-b border-white/[0.08] mb-1">
                  สลับหน้าอย่างรวดเร็ว
                </div>
                <button role="menuitem" onclick="window.salepageStudio.quickNavigate('home')" class="w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors ${isHome ? 'bg-[#e51919]/20 text-white font-semibold' : 'text-[#e5dede] hover:bg-white/[0.06]'}">
                  <span class="flex items-center gap-2.5"><i class="fa-solid fa-house text-[#ff4242] w-4"></i> หน้าหลัก</span>
                  ${isHome ? '<span class="text-[10px] text-[#ff6666]">ใช้งานอยู่</span>' : ''}
                </button>
                <button role="menuitem" onclick="window.salepageStudio.quickNavigate('blocks')" class="w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors ${!isHome && this.activeSidebarTab === 'blocks' ? 'bg-[#e51919]/20 text-white font-semibold' : 'text-[#e5dede] hover:bg-white/[0.06]'}">
                  <span class="flex items-center gap-2.5"><i class="fa-solid fa-cubes-stacked text-[#ff4242] w-4"></i> จัดเรียงบล็อก / ปุ่มลอย</span>
                  <span class="font-mono tabular-nums text-[10px] text-[#a89c9c]">${this.activeTemplate.blocks.length}</span>
                </button>
                <button role="menuitem" onclick="window.salepageStudio.quickNavigate('templates')" class="w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors ${!isHome && this.activeSidebarTab === 'templates' ? 'bg-[#e51919]/20 text-white font-semibold' : 'text-[#e5dede] hover:bg-white/[0.06]'}">
                  <span class="flex items-center gap-2.5"><i class="fa-solid fa-palette text-[#ff4242] w-4"></i> 6 ธีมและเทมเพลต</span>
                  <span class="font-mono tabular-nums text-[10px] text-[#a89c9c]">${TEMPLATES.length}</span>
                </button>
                <button role="menuitem" onclick="window.salepageStudio.quickNavigate('pixel')" class="w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors ${!isHome && this.activeSidebarTab === 'pixel' ? 'bg-[#e51919]/20 text-white font-semibold' : 'text-[#e5dede] hover:bg-white/[0.06]'}">
                  <span class="flex items-center gap-2.5"><i class="fa-solid fa-bullseye text-[#ff4242] w-4"></i> Pixel 3 แพลตฟอร์ม</span>
                  <span class="font-mono tabular-nums text-[10px] text-[#a89c9c]">${pixelTracker.getActivePlatforms().length}/3</span>
                </button>
                <button role="menuitem" onclick="window.salepageStudio.quickNavigate('orders')" class="w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors ${!isHome && this.activeSidebarTab === 'orders' ? 'bg-[#e51919]/20 text-white font-semibold' : 'text-[#e5dede] hover:bg-white/[0.06]'}">
                  <span class="flex items-center gap-2.5"><i class="fa-solid fa-receipt text-[#ff4242] w-4"></i> รายการออเดอร์ COD</span>
                  <span class="font-mono tabular-nums text-[10px] text-[#ff8585]">${this.orders.length}</span>
                </button>

                <div class="border-t border-white/[0.08] my-1.5 pt-1.5">
                  <div class="px-2.5 pb-1 text-[10px] text-[#8e8080]">ข้ามไปยังบล็อกสำคัญ</div>
                  ${this.activeTemplate.blocks
                    .filter((b) => b.type === 'orderForm' || b.type === 'floatingBar' || b.type === 'quickLinks')
                    .map(
                      (b) => `
                    <button role="menuitem" onclick="window.salepageStudio.jumpToBlock('${b.id}')" class="w-full px-3 py-1.5 rounded-lg text-[11px] text-[#d9cfcf] hover:bg-white/[0.06] hover:text-white flex items-center justify-between transition-colors">
                      <span class="truncate">${this.getBlockTitle(b)}</span>
                      <i class="fa-solid fa-arrow-right text-[9px] text-[#ff4242]"></i>
                    </button>`
                    )
                    .join('')}
                </div>

                <div class="border-t border-white/[0.08] mt-1 pt-1 space-y-1">
                  <button role="menuitem" onclick="window.salepageStudio.openXrShowroom()" class="w-full px-3 py-2 rounded-xl text-xs text-[#e5dede] hover:bg-white/[0.06] hover:text-white flex items-center gap-2.5 transition-colors">
                    <i class="fa-solid fa-vr-cardboard text-[#ff4242] w-4"></i>
                    <span>เปิดโหมด 3D XR Showroom</span>
                  </button>
                  ${
                    this.currentUser
                      ? `
                    <div class="px-3 py-1.5 text-[10px] text-[#a89c9c] truncate border-t border-white/[0.06] mt-1 pt-2">
                      ${this.escapeAttr(this.currentUser.email || this.currentUser.displayName || 'สมาชิก')}
                    </div>
                    <button role="menuitem" onclick="window.salepageStudio.signOutUser()" class="w-full px-3 py-2 rounded-xl text-xs text-[#ff8a8a] hover:bg-[#e51919]/15 hover:text-white flex items-center gap-2.5 transition-colors">
                      <i class="fa-solid fa-right-from-bracket w-4"></i>
                      <span>ออกจากระบบ</span>
                    </button>`
                      : `
                    <button role="menuitem" onclick="window.salepageStudio.openAuthPage('login')" class="w-full px-3 py-2 rounded-xl text-xs text-[#ff8a8a] hover:bg-[#e51919]/15 hover:text-white flex items-center gap-2.5 transition-colors">
                      <i class="fa-solid fa-right-to-bracket w-4"></i>
                      <span>เข้าสู่ระบบ / สมัครสมาชิก</span>
                    </button>`
                  }
                </div>
              </div>
              `
                : ''
            }
          </div>
        </nav>

        <!-- Zone 3: Single Primary CTA -->
        <div class="shrink-0">
          ${
            isHome
              ? `<button onclick="window.salepageStudio.startSecureEditor('templates')" class="crimson-cta-glow px-5 py-2.5 rounded-full text-sm font-semibold text-white whitespace-nowrap shrink-0 flex items-center gap-2">
                   <i class="fa-solid ${this.currentUser ? 'fa-rocket' : 'fa-lock'} text-xs"></i>
                   <span>เริ่มใช้งานเลย</span>
                   <i class="fa-solid fa-chevron-right text-xs"></i>
                 </button>`
              : isAuth
                ? `<button onclick="window.salepageStudio.openView('home')" class="px-4 py-2 rounded-full text-xs font-semibold text-[#e5dede] bg-[#180a0a] hover:bg-[#261010] border border-white/15 whitespace-nowrap shrink-0 flex items-center gap-2 transition-colors">
                     <i class="fa-solid fa-arrow-left text-[10px]"></i>
                     <span>กลับหน้าหลัก</span>
                   </button>`
                : `<button id="btnOpenExport" class="crimson-cta-glow px-5 py-2.5 rounded-full text-sm font-semibold text-white whitespace-nowrap shrink-0 flex items-center gap-2">
                     <i class="fa-solid fa-code text-xs"></i>
                     <span>ส่งออกโค้ด HTML</span>
                   </button>`
          }
        </div>
      </header>
    `;
  }

  /* Flagship Landing Overview directly inspired by the attached GIF */
  private renderHomeLanding(): string {
    const counts = pixelTracker.getCounts();
    const activeQuickLinks =
      (this.activeTemplate.blocks.find((b) => b.type === 'quickLinks') as QuickLinksBlock | undefined) ||
      (TEMPLATES[0].blocks.find((b) => b.type === 'quickLinks') as QuickLinksBlock);

    return `
      <main class="flex-1 overflow-y-auto obsidian-crimson-stage">
        <div class="max-w-[1200px] mx-auto px-6 md:px-10 py-10 md:py-14 space-y-16">

          <!-- HERO SPLIT (Mirrors the attached GIF layout) -->
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">

            <!-- Left Column: Phone Mockup or Animated GIF Toggle -->
            <div class="lg:col-span-6 flex flex-col items-center">
              ${
                this.heroStageMode === 'interactive'
                  ? `
                <div class="phone-bezel w-full max-w-[320px] transform lg:-rotate-2 transition-transform duration-300 hover:rotate-0">
                  <div class="phone-screen p-5 pt-7 text-center flex flex-col gap-4">
                    <!-- Store Icon -->
                    <div class="w-16 h-16 mx-auto rounded-2xl bg-white flex items-center justify-center shadow-lg">
                      <span class="font-heading font-extrabold text-3xl text-[#e51919] leading-none">
                        ${this.escapeAttr(activeQuickLinks.logoText)}
                      </span>
                    </div>

                    <!-- Store Name & Tagline -->
                    <div>
                      <h2 class="text-xl font-bold font-heading text-white leading-snug">
                        ${this.escapeAttr(activeQuickLinks.storeName)}
                      </h2>
                      <p class="text-xs text-[#b8abab] mt-1 leading-relaxed">
                        คำโปรยสั้น ๆ เกริ่นให้ลูกค้ารู้จักร้าน
                      </p>
                    </div>

                    <!-- Stacked Action Buttons inside phone -->
                    <div class="space-y-2.5 text-left mt-1">
                      <button onclick="window.salepageStudio.triggerHomePhoneAction('InitiateCheckout', 'สั่งซื้อเลย')" class="w-full crimson-cta-glow px-4 py-3.5 rounded-2xl text-white font-semibold text-sm flex items-center justify-between">
                        <span class="flex items-center gap-3">
                          <span class="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center">
                            <i class="fa-solid fa-bag-shopping text-sm"></i>
                          </span>
                          <span>สั่งซื้อเลย</span>
                        </span>
                        <i class="fa-solid fa-chevron-right text-xs opacity-80"></i>
                      </button>

                      <button onclick="window.salepageStudio.triggerHomePhoneAction('Contact', 'แอดไลน์สอบถาม')" class="w-full ruby-glass-btn px-4 py-3.5 rounded-2xl text-white font-medium text-sm flex items-center justify-between">
                        <span class="flex items-center gap-3">
                          <span class="w-8 h-8 rounded-lg bg-[#e51919]/20 text-[#ff4d4d] flex items-center justify-center">
                            <i class="fa-solid fa-comment-dots text-sm"></i>
                          </span>
                          <span>แอดไลน์สอบถาม</span>
                        </span>
                        <i class="fa-solid fa-chevron-right text-xs opacity-60"></i>
                      </button>

                      <button onclick="window.salepageStudio.triggerHomePhoneAction('ViewContent', 'ดูคลิปสินค้า')" class="w-full ruby-glass-btn px-4 py-3.5 rounded-2xl text-white font-medium text-sm flex items-center justify-between">
                        <span class="flex items-center gap-3">
                          <span class="w-8 h-8 rounded-lg bg-white/10 text-white flex items-center justify-center">
                            <i class="fa-brands fa-tiktok text-sm"></i>
                          </span>
                          <span>ดูคลิปสินค้า</span>
                        </span>
                        <i class="fa-solid fa-chevron-right text-xs opacity-60"></i>
                      </button>
                    </div>

                    <p class="text-[11px] text-[#8c7d7d] pt-2">
                      สร้างด้วย <span class="text-[#ff3b3b] font-semibold">XLINKX Studio</span>
                    </p>
                  </div>
                </div>
                `
                  : `
                <div class="w-full max-w-[540px] rounded-2xl overflow-hidden border border-white/10 shadow-2xl bg-[#0b0404]">
                  <img
                    src="${REFERENCE_GIF_PATH}"
                    alt="ตัวอย่างแอนิเมชันดีไซน์ Landing Page สีดำแดง"
                    referrerpolicy="no-referrer"
                    class="w-full h-auto block object-cover"
                  />
                </div>
                `
              }

              <!-- Segmented toggle between live interactive phone and animated reference GIF -->
              <div class="mt-6 flex items-center gap-1 p-1 rounded-xl bg-[#140808] border border-white/[0.08]">
                <button onclick="window.salepageStudio.setHeroStageMode('interactive')" class="px-4 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${this.heroStageMode === 'interactive' ? 'bg-[#e51919] text-white' : 'text-[#b0a4a4] hover:text-white'}">
                  ทดลองกดปุ่มจริง
                </button>
                <button onclick="window.salepageStudio.setHeroStageMode('gif')" class="px-4 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${this.heroStageMode === 'gif' ? 'bg-[#e51919] text-white' : 'text-[#b0a4a4] hover:text-white'}">
                  ดูภาพต้นแบบแอนิเมชัน
                </button>
              </div>
            </div>

            <!-- Right Column: Headline, Benefits & Primary Action -->
            <div class="lg:col-span-6 space-y-6">
              <div class="space-y-3">
                <p class="text-xs font-medium text-[#ff4d4d] tracking-wide">
                  ระบบสร้างเซลเพจและหน้ารวมลิงก์ · รองรับเก็บเงินปลายทาง
                </p>
                <h1 class="font-heading font-extrabold leading-[1.12] tracking-tight text-white" style="font-size: clamp(2.25rem, 4.2vw, 3.6rem);">
                  สร้าง Landing Page
                  <span class="block mt-1">
                    <span class="text-[#ff2a2a]">ได้ง่ายๆ</span> ด้วยตัวคุณ
                  </span>
                </h1>
                <p class="text-lg md:text-xl font-medium text-[#e7e0e0]">
                  จัดการได้ครบ จบในระบบเดียว
                </p>
              </div>

              <!-- 4 Core Benefits List -->
              <ul class="space-y-3 text-sm md:text-base text-[#d9cfcf]">
                <li class="flex items-center gap-3">
                  <span class="w-6 h-6 rounded-full bg-[#e51919] text-white flex items-center justify-center shrink-0">
                    <i class="fa-solid fa-check text-xs"></i>
                  </span>
                  <span>สร้างหน้าเพจได้ไม่จำกัด</span>
                </li>
                <li class="flex items-center gap-3">
                  <span class="w-6 h-6 rounded-full bg-[#e51919] text-white flex items-center justify-center shrink-0">
                    <i class="fa-solid fa-check text-xs"></i>
                  </span>
                  <span>จัดการปุ่มลอยได้อิสระ</span>
                </li>
                <li class="flex items-center gap-3">
                  <span class="w-6 h-6 rounded-full bg-[#e51919] text-white flex items-center justify-center shrink-0">
                    <i class="fa-solid fa-check text-xs"></i>
                  </span>
                  <span>ดูสถิติแบบเรียลไทม์</span>
                </li>
                <li class="flex items-center gap-3">
                  <span class="w-6 h-6 rounded-full bg-[#e51919] text-white flex items-center justify-center shrink-0">
                    <i class="fa-solid fa-check text-xs"></i>
                  </span>
                  <span>รองรับทุกอุปกรณ์</span>
                </li>
              </ul>

              <!-- Primary Action & Quiet Metrics -->
              <div class="pt-2 flex flex-wrap items-center gap-6">
                <button onclick="window.salepageStudio.openEditorTab('blocks')" class="crimson-cta-glow px-8 py-3.5 rounded-full text-base font-bold text-white whitespace-nowrap flex items-center gap-3">
                  <i class="fa-solid fa-rocket text-sm"></i>
                  <span>เริ่มใช้งานเลย</span>
                  <i class="fa-solid fa-chevron-right text-xs"></i>
                </button>
                <div class="text-xs text-[#a89c9c] font-mono tabular-nums space-y-0.5">
                  <div>PageView: <span id="quickCountPageView" class="text-white font-semibold">${counts.PageView}</span></div>
                  <div>Purchase: <span id="quickCountPurchase" class="text-[#ff4d4d] font-semibold">${counts.Purchase}</span></div>
                </div>
              </div>
            </div>
          </section>

          <!-- 3-COLUMN CAPABILITY STRIP (Unboxed hairline dividers, clean hierarchy) -->
          <section class="grid grid-cols-1 md:grid-cols-3 gap-8 pt-10 border-t border-white/[0.08]">
            <div class="space-y-2.5">
              <p class="text-xs font-mono text-[#ff4d4d]">01</p>
              <h3 class="text-lg font-bold font-heading text-white">Pixel ครบ 3 แพลตฟอร์ม</h3>
              <p class="text-sm text-[#b0a4a4] leading-relaxed">
                เชื่อมต่อ Meta Pixel, TikTok Pixel และ Google Tag พร้อมส่งอีเวนต์และบันทึกผลลงหน้าจอแบบเรียลไทม์
              </p>
              <button onclick="window.salepageStudio.openEditorTab('pixel')" class="text-xs font-medium text-[#ff4d4d] hover:text-white transition-colors pt-1 inline-flex items-center gap-1.5">
                <span>ตั้งค่า Pixel</span>
                <i class="fa-solid fa-arrow-right text-[10px]"></i>
              </button>
            </div>

            <div class="space-y-2.5">
              <p class="text-xs font-mono text-[#ff4d4d]">02</p>
              <h3 class="text-lg font-bold font-heading text-white">6 ธีมสวย สลับได้คลิกเดียว</h3>
              <p class="text-sm text-[#b0a4a4] leading-relaxed">
                เลือกโทนสีให้ตรงกับแบรนด์ของคุณได้ทันที ทั้งดำ-แดงพรีเมียม โรสโกลด์ เขียวมรกต น้ำเงิน และทองอำพัน
              </p>
              <div class="flex items-center gap-2 pt-1">
                ${THEME_PRESETS.map(
                  (t) => `
                  <button
                    onclick="window.salepageStudio.applyThemeAndEdit('${t.id}')"
                    title="${t.name} · ${t.label}"
                    class="w-7 h-7 rounded-full border-2 transition-transform hover:scale-110 ${this.activeThemeId === t.id ? 'border-white scale-110' : 'border-white/20'}"
                    style="background: linear-gradient(135deg, ${t.primaryColor} 55%, ${t.backgroundColor} 100%);"
                    aria-label="ใช้ธีม ${t.name}"
                  ></button>
                `
                ).join('')}
              </div>
            </div>

            <div class="space-y-2.5">
              <p class="text-xs font-mono text-[#ff4d4d]">03</p>
              <h3 class="text-lg font-bold font-heading text-white">จัดการออเดอร์ COD & ส่งออก HTML</h3>
              <p class="text-sm text-[#b0a4a4] leading-relaxed">
                รองรับแบบฟอร์มเก็บเงินปลายทาง ซิงค์ข้อมูลผ่าน Firebase Firestore และส่งออกไฟล์ HTML ใช้งานได้ทันที
              </p>
              <button onclick="window.salepageStudio.openEditorTab('orders')" class="text-xs font-medium text-[#ff4d4d] hover:text-white transition-colors pt-1 inline-flex items-center gap-1.5">
                <span>ดูรายการออเดอร์ (${this.orders.length})</span>
                <i class="fa-solid fa-arrow-right text-[10px]"></i>
              </button>
            </div>
          </section>

          <!-- TEMPLATE SHOWCASE + REFERENCE GIF PREVIEW -->
          <section class="space-y-6 pt-10 border-t border-white/[0.08]">
            <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h2 class="text-2xl font-bold font-heading text-white">เทมเพลตพร้อมใช้ทั้ง 6 รูปแบบ</h2>
                <p class="text-sm text-[#b0a4a4] mt-1">คลิกเลือกแม่แบบเพื่อเข้าสู่หน้าปรับแต่งข้อความ ปุ่มลอย และเชื่อม Pixel</p>
              </div>
              <button onclick="window.salepageStudio.openEditorTab('templates')" class="text-sm text-[#ff4d4d] hover:text-white transition-colors whitespace-nowrap self-start sm:self-auto">
                เปิดทั้งหมดในตัวแก้ไข
              </button>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              ${TEMPLATES.map(
                (tpl, idx) => `
                <button
                  onclick="window.salepageStudio.selectTemplateAndEdit(${idx})"
                  class="group text-left bg-[#120707] border border-white/[0.08] hover:border-[#e51919]/60 rounded-2xl overflow-hidden transition-all duration-200 flex flex-col"
                >
                  <div class="relative aspect-[16/10] w-full overflow-hidden bg-[#1a0b0b]">
                    <img
                      src="${tpl.thumbnail}"
                      alt="${this.escapeAttr(tpl.name)}"
                      referrerpolicy="no-referrer"
                      class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      onerror="this.style.display='none';"
                    />
                    <div class="absolute inset-0 bg-gradient-to-t from-[#0d0505]/90 via-transparent to-transparent"></div>
                  </div>
                  <div class="p-4 flex-1 flex flex-col gap-1.5">
                    <p class="text-xs text-[#b0a4a4]">${tpl.businessType} · ${tpl.blocks.length} บล็อก</p>
                    <h3 class="text-sm font-bold text-white leading-snug line-clamp-1">${tpl.name}</h3>
                    <p class="text-xs text-[#9b8d8d] line-clamp-2 mt-0.5">${tpl.tagline}</p>
                  </div>
                </button>
              `
              ).join('')}
            </div>
          </section>

          <!-- QUIET FOOTER -->
          <footer class="pt-8 pb-6 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#8e8080]">
            <span>XLINKX Studio · ระบบสร้างเซลเพจและหน้ารวมลิงก์สำเร็จรูป</span>
            <span>รองรับ Meta Pixel · TikTok Pixel · Google Tag · Firebase Firestore</span>
          </footer>
        </div>
      </main>
    `;
  }

  /* Obsidian-Crimson Auth Gate Page (Real Firebase Google & Email Authentication) */
  private renderAuthPage(): string {
    const isRegister = this.authMode === 'register';
    const disabledAttr = this.authBusy ? 'disabled' : '';
    return `
      <main class="flex-1 overflow-y-auto obsidian-crimson-stage flex items-center justify-center p-4 sm:p-6">
        <div class="w-full max-w-[440px] rounded-3xl bg-[#100606]/95 border border-white/[0.1] shadow-[0_24px_80px_rgba(0,0,0,0.85),0_0_45px_rgba(229,25,25,0.14)] p-6 sm:p-8 space-y-6">
          <!-- Brand Header -->
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="w-8 h-8 rounded-xl bg-[#e51919]/15 border border-[#e51919]/35 flex items-center justify-center text-[#ff3b3b]">
                  <i class="fa-solid fa-wand-magic-sparkles text-sm"></i>
                </span>
                <h1 class="text-2xl font-extrabold font-heading tracking-tight text-white">
                  XLINKX <span class="text-[#ff2a2a]">Studio</span>
                </h1>
              </div>
              <button
                type="button"
                onclick="window.salepageStudio.openView('home')"
                class="text-[11px] text-[#a89c9c] hover:text-white transition-colors whitespace-nowrap"
              >
                <i class="fa-solid fa-house mr-1 text-[10px]"></i>หน้าหลัก
              </button>
            </div>
            <p class="text-sm text-[#b0a4a4]">
              ระบบสมาชิกสำหรับสร้างเซลเพจและหน้ารวมลิงก์ของคุณเอง
            </p>
          </div>

          <!-- Segmented Login / Register Tabs -->
          <div class="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onclick="window.salepageStudio.setAuthMode('login')"
              ${disabledAttr}
              class="py-3 rounded-xl text-sm font-bold transition-all ${
                !isRegister
                  ? 'bg-[#e51919] text-white shadow-[0_8px_24px_rgba(229,25,25,0.35)]'
                  : 'bg-[#1a0b0b] text-[#d9cfcf] hover:text-white hover:bg-[#241010] border border-white/[0.08]'
              }"
            >
              เข้าสู่ระบบ
            </button>
            <button
              type="button"
              onclick="window.salepageStudio.setAuthMode('register')"
              ${disabledAttr}
              class="py-3 rounded-xl text-sm font-bold transition-all ${
                isRegister
                  ? 'bg-[#e51919] text-white shadow-[0_8px_24px_rgba(229,25,25,0.35)]'
                  : 'bg-[#1a0b0b] text-[#d9cfcf] hover:text-white hover:bg-[#241010] border border-white/[0.08]'
              }"
            >
              สมัครสมาชิก
            </button>
          </div>

          <!-- Verified Real Google Sign-In / Sign-Up Button -->
          <button
            type="button"
            onclick="window.salepageStudio.signInWithGoogle()"
            ${disabledAttr}
            class="w-full py-3 px-4 rounded-xl bg-white hover:bg-[#f2f2f2] text-[#111111] font-semibold text-sm flex items-center justify-center gap-3 shadow-md transition-all active:scale-[0.99] disabled:opacity-60"
          >
            ${
              this.authBusy
                ? '<i class="fa-solid fa-spinner fa-spin text-[#e51919]"></i>'
                : `<svg class="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                     <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/>
                     <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"/>
                     <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"/>
                     <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/>
                   </svg>`
            }
            <span>${isRegister ? 'สมัครสมาชิกด้วย Google' : 'เข้าสู่ระบบด้วย Google'}</span>
          </button>

          <!-- Divider -->
          <div class="relative flex items-center justify-center">
            <div class="border-t border-white/[0.1] w-full"></div>
            <span class="px-3 text-[11px] text-[#8e8080] bg-[#100606] whitespace-nowrap absolute">
              หรือใช้อีเมลและรหัสผ่าน
            </span>
          </div>

          ${
            this.authError
              ? `<div role="alert" class="p-3 rounded-xl bg-[#2a0909] border border-[#e51919]/50 text-xs text-[#ffb0b0] leading-relaxed flex items-start gap-2">
                   <i class="fa-solid fa-circle-exclamation text-[#ff4242] mt-0.5 shrink-0"></i>
                   <span>${this.escapeAttr(this.authError)}</span>
                 </div>`
              : ''
          }
          ${
            this.authSuccess
              ? `<div role="status" class="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-300 leading-relaxed flex items-start gap-2">
                   <i class="fa-solid fa-circle-check text-emerald-400 mt-0.5 shrink-0"></i>
                   <span>${this.escapeAttr(this.authSuccess)}</span>
                 </div>`
              : ''
          }

          <!-- Real Firebase Email / Password Form -->
          <form onsubmit="event.preventDefault(); window.salepageStudio.submitAuthForm(this)" class="space-y-4">
            <div>
              <label for="authEmailInput" class="block text-xs font-semibold text-white mb-1.5">
                อีเมล (ชื่อบัญชี)
              </label>
              <input
                id="authEmailInput"
                name="authEmail"
                type="email"
                autocomplete="email"
                required
                value="${this.escapeAttr(this.authEmailDraft)}"
                oninput="window.salepageStudio.updateAuthEmailDraft(this.value)"
                placeholder="name@example.com"
                ${disabledAttr}
                class="w-full px-3.5 py-2.5 rounded-xl bg-[#090303] border border-white/15 focus:border-[#e51919] focus:outline-none text-white text-sm placeholder:text-[#6e5f5f]"
              />
            </div>

            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label for="authPasswordInput" class="block text-xs font-semibold text-white">
                  รหัสผ่าน
                </label>
                ${
                  !isRegister
                    ? `<button type="button" onclick="window.salepageStudio.sendAuthPasswordReset()" class="text-[11px] text-[#ff6666] hover:text-white transition-colors">
                         ลืมรหัสผ่าน?
                       </button>`
                    : ''
                }
              </div>
              <div class="relative">
                <input
                  id="authPasswordInput"
                  name="authPassword"
                  type="${this.showAuthPassword ? 'text' : 'password'}"
                  autocomplete="${isRegister ? 'new-password' : 'current-password'}"
                  required
                  minlength="6"
                  placeholder="อย่างน้อย 6 ตัวอักษร"
                  ${disabledAttr}
                  class="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#090303] border border-white/15 focus:border-[#e51919] focus:outline-none text-white text-sm placeholder:text-[#6e5f5f]"
                />
                <button
                  type="button"
                  onclick="window.salepageStudio.toggleAuthPasswordVisibility()"
                  aria-label="แสดงหรือซ่อนรหัสผ่าน"
                  class="absolute right-3 top-1/2 -translate-y-1/2 text-[#8e8080] hover:text-white text-xs"
                >
                  <i id="authPasswordEyeIcon" class="fa-regular ${this.showAuthPassword ? 'fa-eye-slash' : 'fa-eye'}"></i>
                </button>
              </div>
            </div>

            ${
              isRegister
                ? `
            <div>
              <label for="authConfirmInput" class="block text-xs font-semibold text-white mb-1.5">
                ยืนยันรหัสผ่าน
              </label>
              <input
                id="authConfirmInput"
                name="authConfirmPassword"
                type="${this.showAuthPassword ? 'text' : 'password'}"
                autocomplete="new-password"
                required
                minlength="6"
                placeholder="กรอกรหัสผ่านอีกครั้ง"
                ${disabledAttr}
                class="w-full px-3.5 py-2.5 rounded-xl bg-[#090303] border border-white/15 focus:border-[#e51919] focus:outline-none text-white text-sm placeholder:text-[#6e5f5f]"
              />
            </div>`
                : ''
            }

            <button
              type="submit"
              ${disabledAttr}
              class="w-full crimson-cta-glow py-3 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60"
            >
              ${this.authBusy ? '<i class="fa-solid fa-spinner fa-spin"></i>' : ''}
              <span>${isRegister ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ'}</span>
            </button>
          </form>

          <!-- Real Security Verification Note -->
          <div class="pt-2 border-t border-white/[0.08] flex items-center justify-center gap-2 text-[11px] text-[#9b8d8d] text-center">
            <i class="fa-solid fa-shield-halved text-[#ff4242] shrink-0"></i>
            <span>ตรวจสอบตัวตนจริงผ่าน Firebase Authentication · รองรับยืนยันอีเมลและกู้คืนรหัสผ่าน</span>
          </div>
        </div>
      </main>
    `;
  }

  /* Main Drag/Reorder Studio Workspace */
  private renderEditorWorkspace(): string {
    return `
      <!-- Workspace Utility Sub-bar (6-Theme Switcher + Viewport Switcher + Preview) -->
      <div class="bg-[#100606] border-b border-white/[0.08] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0 z-20">
        <!-- 6 One-Click Theme Swatches -->
        <div class="flex items-center gap-2 overflow-x-auto">
          <span class="text-[11px] text-[#a89c9c] whitespace-nowrap shrink-0">6 ธีม:</span>
          <div class="flex items-center gap-1">
            ${THEME_PRESETS.map(
              (t) => `
              <button
                onclick="window.salepageStudio.applyTheme('${t.id}')"
                title="${t.name} · ${t.label}"
                class="flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] whitespace-nowrap shrink-0 border transition-colors ${this.activeThemeId === t.id ? 'border-[#e51919] bg-[#e51919]/15 text-white' : 'border-white/[0.08] bg-[#180a0a] text-[#b0a4a4] hover:text-white'}"
              >
                <span class="w-2.5 h-2.5 rounded-full shrink-0 border border-white/25" style="background-color: ${t.primaryColor};"></span>
                <span class="hidden xl:inline">${t.label}</span>
              </button>
            `
            ).join('')}
          </div>
        </div>

        <!-- Viewport Switcher & Preview Toggle (Compact) -->
        <div class="flex items-center gap-1.5 shrink-0">
          <div class="flex items-center bg-[#070303] p-0.5 rounded-md border border-white/[0.08]">
            <button id="device-mobile" class="px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${this.currentDevice === 'mobile' ? 'bg-[#e51919] text-white' : 'text-[#b0a4a4] hover:text-white'}" title="มุมมองมือถือ">
              <i class="fa-solid fa-mobile-screen text-[10px]"></i>
              <span class="hidden sm:inline">มือถือ</span>
            </button>
            <button id="device-tablet" class="px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${this.currentDevice === 'tablet' ? 'bg-[#e51919] text-white' : 'text-[#b0a4a4] hover:text-white'}" title="มุมมองแท็บเล็ต">
              <i class="fa-solid fa-tablet-screen-button text-[10px]"></i>
              <span class="hidden sm:inline">แท็บเล็ต</span>
            </button>
            <button id="device-desktop" class="px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${this.currentDevice === 'desktop' ? 'bg-[#e51919] text-white' : 'text-[#b0a4a4] hover:text-white'}" title="มุมมองเดสก์ท็อป">
              <i class="fa-solid fa-desktop text-[10px]"></i>
              <span class="hidden sm:inline">เดสก์ท็อป</span>
            </button>
          </div>

          <button id="btnTogglePreview" class="px-2 py-1 rounded-md text-[11px] font-medium border whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors ${this.isPreviewMode ? 'bg-[#e51919]/20 text-[#ff6666] border-[#e51919]/50' : 'bg-[#180a0a] text-[#e5dede] border-white/[0.1] hover:border-white/25'}">
            <i class="fa-regular ${this.isPreviewMode ? 'fa-pen-to-square' : 'fa-eye'} text-[10px]"></i>
            <span>${this.isPreviewMode ? 'แก้ไข' : 'ตัวอย่าง'}</span>
          </button>

          <button
            id="btnSaveSettings"
            type="button"
            onclick="window.salepageStudio.saveAllSettings()"
            title="${this.lastSavedAt ? `บันทึกล่าสุด ${this.lastSavedAt}` : 'บันทึกการตั้งค่าเทมเพลต บล็อก ปุ่มลอย และ Pixel ทั้งหมด'}"
            class="px-2.5 py-1 rounded-md text-[11px] font-semibold border whitespace-nowrap shrink-0 flex items-center gap-1 transition-all ${
              this.justSaved
                ? 'bg-emerald-600/25 text-emerald-300 border-emerald-500/50'
                : 'bg-[#e51919] hover:bg-[#ff2a2a] text-white border-[#e51919]/80 shadow-[0_0_10px_rgba(229,25,25,0.28)] hover:shadow-[0_0_16px_rgba(229,25,25,0.45)]'
            }"
          >
            <i class="fa-solid ${this.justSaved ? 'fa-check' : 'fa-floppy-disk'} text-[10px]"></i>
            <span>${this.justSaved ? 'บันทึกแล้ว' : 'บันทึก'}</span>
          </button>
        </div>
      </div>

      <!-- Main 3-Column Builder Grid -->
      <div class="flex flex-1 overflow-hidden relative">
        ${!this.isPreviewMode ? this.renderLeftSidebar() : ''}
        ${this.renderCanvasArea()}
        ${!this.isPreviewMode ? this.renderRightSidebar() : ''}
      </div>
    `;
  }

  private renderLeftSidebar(): string {
    return `
      <aside class="w-80 bg-[#0e0606] border-r border-white/[0.08] flex flex-col shrink-0 z-20">
        <!-- Sidebar Navigation Tabs -->
        <div class="grid grid-cols-4 border-b border-white/[0.08] p-1.5 bg-[#090303] gap-1 text-xs">
          <button id="tab-templates" class="py-2 px-1 text-center font-medium rounded-lg transition-colors flex flex-col items-center gap-1 ${this.activeSidebarTab === 'templates' ? 'bg-[#e51919] text-white' : 'text-[#a89c9c] hover:text-white hover:bg-[#1a0b0b]'}">
            <i class="fa-solid fa-table-cells-large text-xs"></i>
            <span class="text-[10px] whitespace-nowrap">6 เทมเพลต</span>
          </button>
          <button id="tab-blocks" class="py-2 px-1 text-center font-medium rounded-lg transition-colors flex flex-col items-center gap-1 ${this.activeSidebarTab === 'blocks' ? 'bg-[#e51919] text-white' : 'text-[#a89c9c] hover:text-white hover:bg-[#1a0b0b]'}">
            <i class="fa-solid fa-cubes-stacked text-xs"></i>
            <span class="text-[10px] whitespace-nowrap">บล็อก/ลอย</span>
          </button>
          <button id="tab-pixel" class="py-2 px-1 text-center font-medium rounded-lg transition-colors flex flex-col items-center gap-1 ${this.activeSidebarTab === 'pixel' ? 'bg-[#e51919] text-white' : 'text-[#a89c9c] hover:text-white hover:bg-[#1a0b0b]'}">
            <i class="fa-solid fa-bullseye text-xs"></i>
            <span class="text-[10px] whitespace-nowrap">Pixel 3</span>
          </button>
          <button id="tab-orders" class="py-2 px-1 text-center font-medium rounded-lg transition-colors flex flex-col items-center gap-1 ${this.activeSidebarTab === 'orders' ? 'bg-[#e51919] text-white' : 'text-[#a89c9c] hover:text-white hover:bg-[#1a0b0b]'}">
            <i class="fa-solid fa-receipt text-xs"></i>
            <span class="text-[10px] whitespace-nowrap">ออเดอร์ (${this.orders.length})</span>
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-4 space-y-4">
          ${this.renderTabContent()}
        </div>
      </aside>
    `;
  }

  private renderTabContent(): string {
    switch (this.activeSidebarTab) {
      case 'templates':
        return `
          <div class="space-y-4">
            <div>
              <h3 class="font-bold text-sm text-white font-heading">เลือกเทมเพลตสำเร็จรูป</h3>
              <p class="text-xs text-[#a89c9c] mt-0.5">มีครบทั้งหน้ารวมลิงก์สั่งซื้อด่วน และเซลเพจปิดการขาย</p>
            </div>
            <div class="space-y-3">
              ${TEMPLATES.map(
                (tpl, idx) => `
                <button
                  type="button"
                  onclick="window.salepageStudio.switchTemplate(${idx})"
                  class="w-full text-left p-2.5 rounded-xl border transition-colors ${idx === this.currentTemplateIndex ? 'bg-[#220a0a] border-[#e51919]' : 'bg-[#140808] border-white/[0.08] hover:border-white/25'}"
                >
                  <div class="relative h-24 rounded-lg overflow-hidden mb-2 bg-[#1c0c0c]">
                    <img src="${tpl.thumbnail}" alt="${this.escapeAttr(tpl.name)}" referrerpolicy="no-referrer" class="w-full h-full object-cover" onerror="this.style.display='none';" />
                    <div class="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent"></div>
                  </div>
                  <p class="text-[11px] text-[#a89c9c]">${tpl.businessType} · ${tpl.blocks.length} บล็อก${idx === this.currentTemplateIndex ? ' · กำลังใช้งาน' : ''}</p>
                  <h4 class="font-semibold text-xs text-white line-clamp-1 mt-0.5">${tpl.name}</h4>
                </button>`
              ).join('')}
            </div>
          </div>
        `;

      case 'blocks':
        return `
          <div class="space-y-5">
            <div>
              <h3 class="font-bold text-sm text-white font-heading">จัดเรียงบล็อก & ปุ่มลอย</h3>
              <p class="text-xs text-[#a89c9c] mt-0.5">ลากวางสลับลำดับ หรือคลิกเพื่อแก้ไขแต่ละส่วน</p>
            </div>

            <div class="space-y-1.5" id="sortableBlockList">
              ${this.activeTemplate.blocks
                .map((block, idx) => {
                  const isLockedFirst = idx === 0;
                  return `
                <div
                  ${isLockedFirst ? 'draggable="false"' : `draggable="true" ondragstart="window.salepageStudio.handleBlockDragStart(event, ${idx})" ondragover="window.salepageStudio.handleBlockDragOver(event, ${idx})" ondragleave="window.salepageStudio.handleBlockDragLeave(event)" ondrop="window.salepageStudio.handleBlockDrop(event, ${idx})" ondragend="window.salepageStudio.handleBlockDragEnd()"`}
                  class="p-2.5 rounded-lg border flex items-center justify-between gap-1 text-xs ${isLockedFirst ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'} transition-colors ${this.selectedBlockId === block.id ? 'bg-[#260b0b] border-[#e51919] shadow-[0_0_16px_rgba(229,25,25,0.22)]' : isLockedFirst ? 'bg-[#1a0b0b] border-[#e51919]/35' : 'bg-[#150909] border-white/[0.08] hover:border-white/25'}"
                >
                  <button type="button" class="flex items-center gap-2 overflow-hidden text-left flex-1 min-w-0" onclick="window.salepageStudio.selectBlock('${block.id}')">
                    ${
                      isLockedFirst
                        ? '<i class="fa-solid fa-lock text-[10px] text-[#e51919] shrink-0" title="แถบแรกถูกยึดไว้"></i>'
                        : '<i class="fa-solid fa-grip-vertical text-[10px] text-[#7a6969] shrink-0"></i>'
                    }
                    <span class="w-5 h-5 rounded bg-white/10 text-[#fafafa] flex items-center justify-center text-[10px] font-mono tabular-nums shrink-0">${idx + 1}</span>
                    <span class="font-medium text-[#f5eded] truncate">${isLockedFirst ? 'หน้ารวมลิ้ง' : this.getBlockTitle(block)}</span>
                    ${
                      isLockedFirst
                        ? `<span class="text-[9px] font-mono text-[#ff9b9b] bg-[#e51919]/15 border border-[#e51919]/30 px-1.5 py-0.5 rounded shrink-0 ml-1 truncate max-w-[78px]" title="/${this.escapeAttr(this.getEffectiveSlug())}">/${this.escapeAttr(this.getEffectiveSlug())}</span>`
                        : ''
                    }
                  </button>
                  <div class="flex items-center gap-0.5 text-[#a89c9c] shrink-0">
                    <button onclick="window.salepageStudio.moveBlock(${idx}, -1)" ${idx <= 1 ? 'disabled class="opacity-25 p-1"' : 'class="p-1 hover:text-white"'} title="เลื่อนขึ้น">
                      <i class="fa-solid fa-arrow-up text-[10px]"></i>
                    </button>
                    <button onclick="window.salepageStudio.moveBlock(${idx}, 1)" ${isLockedFirst || idx === this.activeTemplate.blocks.length - 1 ? 'disabled class="opacity-25 p-1"' : 'class="p-1 hover:text-white"'} title="เลื่อนลง">
                      <i class="fa-solid fa-arrow-down text-[10px]"></i>
                    </button>
                    <button onclick="window.salepageStudio.toggleBlockVisibility('${block.id}')" class="p-1 hover:text-white" title="${block.visible ? 'ซ่อนบล็อก' : 'แสดงบล็อก'}">
                      <i class="fa-regular ${block.visible ? 'fa-eye text-emerald-400' : 'fa-eye-slash text-[#6e5f5f]'} text-[10px]"></i>
                    </button>
                    <button onclick="window.salepageStudio.deleteBlock('${block.id}')" ${isLockedFirst ? 'disabled class="opacity-25 p-1" title="แถบแรกถูกยึดไว้"' : 'class="p-1 hover:text-[#ff4d4d]" title="ลบบล็อก"'}>
                      <i class="fa-solid fa-trash-can text-[10px]"></i>
                    </button>
                  </div>
                </div>`;
                })
                .join('')}
            </div>

            <div class="pt-4 border-t border-white/[0.08]">
              <h4 class="font-semibold text-xs text-[#e5dede] mb-2.5">เพิ่มบล็อกใหม่</h4>
              <div class="grid grid-cols-2 gap-2 text-xs">
                <button onclick="window.salepageStudio.addBlock('quickLinks')" class="p-2.5 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-left transition-colors flex flex-col gap-1">
                  <i class="fa-solid fa-link text-[#ff4242]"></i>
                  <span class="font-medium text-white">ปุ่มลิงก์ด่วน</span>
                </button>
                <button onclick="window.salepageStudio.addBlock('hero')" class="p-2.5 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-left transition-colors flex flex-col gap-1">
                  <i class="fa-solid fa-flag text-[#ff4242]"></i>
                  <span class="font-medium text-white">แบนเนอร์หลัก</span>
                </button>
                <button onclick="window.salepageStudio.addBlock('video')" class="p-2.5 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-left transition-colors flex flex-col gap-1" title="เพิ่มรูปภาพ GIF หรือวิดีโอ รองรับทุกขนาด">
                  <i class="fa-solid fa-photo-film text-amber-400"></i>
                  <span class="font-medium text-white">ภาพ / GIF / วิดีโอ</span>
                </button>
                <button onclick="window.salepageStudio.addBlock('features')" class="p-2.5 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-left transition-colors flex flex-col gap-1">
                  <i class="fa-solid fa-list-check text-sky-400"></i>
                  <span class="font-medium text-white">จุดเด่นสินค้า</span>
                </button>
                <button onclick="window.salepageStudio.addBlock('pricing')" class="p-2.5 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-left transition-colors flex flex-col gap-1">
                  <i class="fa-solid fa-tags text-emerald-400"></i>
                  <span class="font-medium text-white">ตารางราคา</span>
                </button>
                <button onclick="window.salepageStudio.addBlock('floatingBar')" class="p-2.5 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-left transition-colors flex flex-col gap-1">
                  <i class="fa-solid fa-thumbtack text-[#ff4242]"></i>
                  <span class="font-medium text-white">ปุ่มลอยด้านล่าง</span>
                </button>
              </div>
            </div>
          </div>
        `;

      case 'pixel': {
        const config = pixelTracker.getConfig();
        const extraPixels = config.extraMetaPixels || [];
        const isMetaCollapsed = this.collapsedPixelCards.has('meta');
        const isTiktokCollapsed = this.collapsedPixelCards.has('tiktok');
        const isGoogleCollapsed = this.collapsedPixelCards.has('google');
        return `
          <div class="space-y-3">
            <div>
              <h3 class="font-bold text-sm text-white font-heading">Pixel ครบ 3 แพลตฟอร์ม</h3>
              <p class="text-xs text-[#a89c9c] mt-0.5">ตั้งค่า Meta (Facebook), TikTok และ Google Tag · พับเก็บหรือเพิ่ม Pixel ใหม่ได้</p>
            </div>

            <!-- 1. Meta (Facebook) Pixel — Collapsible -->
            <div class="rounded-xl bg-[#140808] border border-[#1877F2]/35 overflow-hidden">
              <div class="p-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onclick="window.salepageStudio.togglePixelCardCollapse('meta')"
                  class="flex items-center gap-2 text-left flex-1 min-w-0"
                  title="${isMetaCollapsed ? 'ขยายการตั้งค่า' : 'พับเก็บ'}"
                >
                  <i class="fa-solid fa-chevron-${isMetaCollapsed ? 'right' : 'down'} text-[10px] text-[#8ec1ff] shrink-0 w-3"></i>
                  <i class="fa-brands fa-facebook text-[#4f9dff] shrink-0"></i>
                  <span class="text-xs font-semibold text-white truncate">Meta (Facebook) Pixel</span>
                </button>
                <label class="relative inline-flex items-center cursor-pointer shrink-0">
                  <input type="checkbox" ${config.isEnabled ? 'checked' : ''} onchange="window.salepageStudio.togglePixelEnabled(this.checked)" class="sr-only peer">
                  <div class="relative w-8 h-[18px] bg-white/15 rounded-full peer peer-checked:bg-[#1877F2] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:after:translate-x-3.5"></div>
                </label>
              </div>
              ${
                isMetaCollapsed
                  ? `<div class="px-3 pb-2.5 text-[10px] font-mono text-[#a89c9c] truncate">${this.escapeAttr(config.pixelId || 'ยังไม่ระบุ Pixel ID')}</div>`
                  : `
              <div class="px-3 pb-3 pt-0.5 space-y-2.5 border-t border-white/[0.06]">
                <input id="pixelIdInput" type="text" value="${this.escapeAttr(config.pixelId)}" placeholder="Meta Pixel ID" class="w-full mt-2 bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono focus:outline-none focus:border-[#1877F2]" />
                <input id="fbPixelNameInput" type="text" value="${this.escapeAttr(config.pixelName || '')}" placeholder="ชื่อ Pixel (ไว้จำเอง)" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 focus:outline-none focus:border-[#1877F2]" />
                <div class="grid grid-cols-2 gap-2">
                  <input id="pixelTestCodeInput" type="text" value="${this.escapeAttr(config.testEventCode || '')}" placeholder="Test Event Code" class="w-full bg-[#0a0404] text-white px-2.5 py-2 text-[11px] rounded-lg border border-white/10 font-mono focus:outline-none focus:border-[#1877F2]" />
                  <select id="fbCurrencySelect" class="w-full bg-[#0a0404] text-white px-2.5 py-2 text-[11px] rounded-lg border border-white/10 focus:outline-none focus:border-[#1877F2]">
                    <option value="THB" ${(config.currency || 'THB') === 'THB' ? 'selected' : ''}>THB (บาท)</option>
                    <option value="USD" ${config.currency === 'USD' ? 'selected' : ''}>USD ($)</option>
                    <option value="MYR" ${config.currency === 'MYR' ? 'selected' : ''}>MYR (RM)</option>
                  </select>
                </div>
                <input id="fbCapiTokenInput" type="password" value="${this.escapeAttr(config.capiAccessToken || '')}" placeholder="Conversions API Token (ถ้ามี)" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono focus:outline-none focus:border-[#1877F2]" />
                <div class="space-y-1.5 pt-1">
                  <label class="flex items-center justify-between text-[11px] text-[#d9cfcf] cursor-pointer">
                    <span>ยิง PageView อัตโนมัติเมื่อเปิดหน้า</span>
                    <input id="fbAutoPageView" type="checkbox" ${config.autoPageView !== false ? 'checked' : ''} class="accent-[#1877F2]" />
                  </label>
                  <label class="flex items-center justify-between text-[11px] text-[#d9cfcf] cursor-pointer">
                    <span>เปิด Advanced Matching</span>
                    <input id="fbAdvancedMatching" type="checkbox" ${config.advancedMatching ? 'checked' : ''} class="accent-[#1877F2]" />
                  </label>
                </div>
              </div>`
              }
            </div>

            <!-- Extra Meta Pixels -->
            ${extraPixels
              .map((ep, idx) => {
                const cardKey = `extra-${ep.id}`;
                const collapsed = this.collapsedPixelCards.has(cardKey);
                return `
              <div class="rounded-xl bg-[#140808] border border-[#1877F2]/25 overflow-hidden">
                <div class="p-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onclick="window.salepageStudio.togglePixelCardCollapse('${ep.id ? cardKey : idx}')"
                    class="flex items-center gap-2 text-left flex-1 min-w-0"
                    title="${collapsed ? 'ขยาย' : 'พับเก็บ'}"
                  >
                    <i class="fa-solid fa-chevron-${collapsed ? 'right' : 'down'} text-[10px] text-[#8ec1ff] shrink-0 w-3"></i>
                    <i class="fa-brands fa-facebook text-[#4f9dff] shrink-0"></i>
                    <span class="text-xs font-semibold text-white truncate">${this.escapeAttr(ep.pixelName || `Meta Pixel #${idx + 2}`)}</span>
                  </button>
                  <div class="flex items-center gap-2 shrink-0">
                    <label class="relative inline-flex items-center cursor-pointer">
                      <input type="checkbox" ${ep.isEnabled ? 'checked' : ''} onchange="window.salepageStudio.updateExtraMetaPixel('${ep.id}', 'isEnabled', this.checked)" class="sr-only peer">
                      <div class="relative w-8 h-[18px] bg-white/15 rounded-full peer peer-checked:bg-[#1877F2] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:after:translate-x-3.5"></div>
                    </label>
                    <button type="button" onclick="window.salepageStudio.removeExtraMetaPixel('${ep.id}')" class="text-[#a89c9c] hover:text-[#ff4d4d] p-0.5" title="ลบ Pixel นี้">
                      <i class="fa-solid fa-trash-can text-[11px]"></i>
                    </button>
                  </div>
                </div>
                ${
                  collapsed
                    ? `<div class="px-3 pb-2.5 text-[10px] font-mono text-[#a89c9c] truncate">${this.escapeAttr(ep.pixelId || 'ยังไม่ระบุ Pixel ID')}</div>`
                    : `
                <div class="px-3 pb-3 pt-2 space-y-2 border-t border-white/[0.06]">
                  <input type="text" value="${this.escapeAttr(ep.pixelId)}" placeholder="Meta Pixel ID" onchange="window.salepageStudio.updateExtraMetaPixel('${ep.id}', 'pixelId', this.value)" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono focus:outline-none focus:border-[#1877F2]" />
                  <input type="text" value="${this.escapeAttr(ep.pixelName)}" placeholder="ชื่อ Pixel (ไว้จำเอง)" onchange="window.salepageStudio.updateExtraMetaPixel('${ep.id}', 'pixelName', this.value)" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 focus:outline-none focus:border-[#1877F2]" />
                  <input type="text" value="${this.escapeAttr(ep.testEventCode || '')}" placeholder="Test Event Code (ถ้ามี)" onchange="window.salepageStudio.updateExtraMetaPixel('${ep.id}', 'testEventCode', this.value)" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono focus:outline-none focus:border-[#1877F2]" />
                  <input type="password" value="${this.escapeAttr(ep.capiAccessToken || '')}" placeholder="Conversions API Token (ถ้ามี)" onchange="window.salepageStudio.updateExtraMetaPixel('${ep.id}', 'capiAccessToken', this.value)" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono focus:outline-none focus:border-[#1877F2]" />
                </div>`
                }
              </div>`;
              })
              .join('')}

            <button
              type="button"
              onclick="window.salepageStudio.addExtraMetaPixel()"
              class="w-full py-2 px-3 rounded-xl bg-[#101829] hover:bg-[#16233d] border border-dashed border-[#1877F2]/55 text-[#8ec1ff] hover:text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <i class="fa-solid fa-plus text-[10px]"></i>
              <span>เพิ่มพิกเซลใหม่</span>
            </button>

            <!-- 2. TikTok Pixel — Collapsible -->
            <div class="rounded-xl bg-[#140808] border border-white/[0.08] overflow-hidden">
              <div class="p-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onclick="window.salepageStudio.togglePixelCardCollapse('tiktok')"
                  class="flex items-center gap-2 text-left flex-1 min-w-0"
                >
                  <i class="fa-solid fa-chevron-${isTiktokCollapsed ? 'right' : 'down'} text-[10px] text-[#a89c9c] shrink-0 w-3"></i>
                  <i class="fa-brands fa-tiktok text-white shrink-0"></i>
                  <span class="text-xs font-semibold text-white truncate">TikTok Pixel</span>
                </button>
                <label class="relative inline-flex items-center cursor-pointer shrink-0">
                  <input type="checkbox" ${config.tiktokEnabled ? 'checked' : ''} onchange="window.salepageStudio.togglePlatform('tiktok', this.checked)" class="sr-only peer">
                  <div class="relative w-8 h-[18px] bg-white/15 rounded-full peer peer-checked:bg-[#e51919] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:after:translate-x-3.5"></div>
                </label>
              </div>
              ${
                isTiktokCollapsed
                  ? `<div class="px-3 pb-2.5 text-[10px] font-mono text-[#a89c9c] truncate">${this.escapeAttr(config.tiktokPixelId || 'ยังไม่ระบุ Pixel ID')}</div>`
                  : `<div class="px-3 pb-3 pt-2 border-t border-white/[0.06]"><input id="tiktokPixelInput" type="text" value="${this.escapeAttr(config.tiktokPixelId)}" placeholder="TikTok Pixel ID" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono" /></div>`
              }
            </div>

            <!-- 3. Google Tag (GA4 / Google Ads) — Collapsible -->
            <div class="rounded-xl bg-[#140808] border border-white/[0.08] overflow-hidden">
              <div class="p-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onclick="window.salepageStudio.togglePixelCardCollapse('google')"
                  class="flex items-center gap-2 text-left flex-1 min-w-0"
                >
                  <i class="fa-solid fa-chevron-${isGoogleCollapsed ? 'right' : 'down'} text-[10px] text-[#a89c9c] shrink-0 w-3"></i>
                  <i class="fa-brands fa-google text-amber-400 shrink-0"></i>
                  <span class="text-xs font-semibold text-white truncate">Google Tag (GA4)</span>
                </button>
                <label class="relative inline-flex items-center cursor-pointer shrink-0">
                  <input type="checkbox" ${config.googleEnabled ? 'checked' : ''} onchange="window.salepageStudio.togglePlatform('google', this.checked)" class="sr-only peer">
                  <div class="relative w-8 h-[18px] bg-white/15 rounded-full peer peer-checked:bg-[#e51919] after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:after:translate-x-3.5"></div>
                </label>
              </div>
              ${
                isGoogleCollapsed
                  ? `<div class="px-3 pb-2.5 text-[10px] font-mono text-[#a89c9c] truncate">${this.escapeAttr(config.googleTagId || 'ยังไม่ระบุ Tag ID')}</div>`
                  : `<div class="px-3 pb-3 pt-2 border-t border-white/[0.06]"><input id="googleTagInput" type="text" value="${this.escapeAttr(config.googleTagId)}" placeholder="G-XXXXXXXXXX หรือ AW-XXXXX" class="w-full bg-[#0a0404] text-white px-3 py-2 text-xs rounded-lg border border-white/10 font-mono" /></div>`
              }
            </div>

            <button onclick="window.salepageStudio.savePixelConfig()" class="w-full py-2.5 rounded-xl bg-[#e51919] hover:bg-[#ff2a2a] text-white font-semibold text-xs transition-colors">
              บันทึกการตั้งค่าทั้ง 3 แพลตฟอร์ม
            </button>

            <!-- Test Fire Simulator -->
            <div class="pt-3 border-t border-white/[0.08]">
              <div class="flex items-center justify-between mb-2">
                <span class="text-xs font-semibold text-[#e5dede]">ทดสอบยิงอีเวนต์</span>
                <button onclick="pixelTracker.resetCounters()" class="text-[11px] text-[#ff4d4d] hover:underline">รีเซ็ตตัวนับ</button>
              </div>
              <div class="grid grid-cols-2 gap-1.5 text-xs">
                <button onclick="pixelTracker.track('PageView', { title: 'Test PV' }, 'simulation')" class="p-2 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-[#e5dede] text-left">
                  PageView
                </button>
                <button onclick="pixelTracker.track('ViewContent', { content_name: 'ดูคลิปสินค้า', value: 890 }, 'simulation')" class="p-2 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-[#e5dede] text-left">
                  ViewContent
                </button>
                <button onclick="pixelTracker.track('AddToCart', { content_name: 'ชุดขายดี 2 แถม 1', value: 890 }, 'simulation')" class="p-2 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-[#e5dede] text-left">
                  AddToCart
                </button>
                <button onclick="pixelTracker.track('InitiateCheckout', { value: 890 }, 'simulation')" class="p-2 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-[#e5dede] text-left">
                  InitiateCheckout
                </button>
                <button onclick="pixelTracker.track('Lead', { form_name: 'COD Lead' }, 'simulation')" class="p-2 rounded-lg bg-[#160a0a] hover:bg-[#240e0e] border border-white/[0.08] text-[#e5dede] text-left">
                  Lead
                </button>
                <button onclick="pixelTracker.track('Purchase', { value: 890, currency: 'THB', num_items: 1 }, 'simulation')" class="p-2 rounded-lg bg-[#240a0a] hover:bg-[#381010] border border-[#e51919]/40 text-white font-semibold text-left">
                  Purchase (฿890)
                </button>
              </div>
            </div>
          </div>
        `;
      }

      case 'orders':
        return `
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <h3 class="font-bold text-sm text-white font-heading">รายการออเดอร์ COD</h3>
                <p class="text-xs text-[#a89c9c]">คำสั่งซื้อจากหน้าเซลเพจทั้งหมด</p>
              </div>
              <button onclick="window.salepageStudio.exportOrdersCsv()" class="px-2.5 py-1.5 bg-[#180a0a] hover:bg-[#260e0e] border border-white/10 text-white rounded-lg text-xs whitespace-nowrap flex items-center gap-1.5" title="ส่งออกไฟล์ CSV">
                <i class="fa-solid fa-download text-[10px]"></i>
                <span>CSV</span>
              </button>
            </div>

            ${
              !isVerifiedAdmin(this.currentUser)
                ? `
                  <div class="p-3.5 rounded-xl bg-[#1a0b0b] border border-[#e51919]/30 text-xs space-y-2.5">
                    <p class="text-[#e7dede] leading-relaxed">
                      ${
                        this.currentUser
                          ? `บัญชี ${this.escapeAttr(this.currentUser.email || '')} ไม่มีสิทธิ์ผู้ดูแลระบบ`
                          : 'เข้าสู่ระบบผู้ดูแลด้วย Google เพื่อซิงค์ออเดอร์และการตั้งค่า Pixel กับ Firestore'
                      }
                    </p>
                    <button onclick="window.salepageStudio.${this.currentUser ? 'signOutUser()' : 'signInWithGoogle()'}" class="w-full py-2 rounded-lg bg-[#e51919] hover:bg-[#ff2a2a] text-white font-semibold text-xs transition-colors flex items-center justify-center gap-2">
                      <i class="fa-brands fa-google text-xs"></i>
                      <span>${this.currentUser ? 'ออกจากระบบ' : 'เข้าสู่ระบบด้วย Google'}</span>
                    </button>
                  </div>
                `
                : `
                  <div class="flex items-center justify-between py-2 border-b border-white/[0.08] text-xs">
                    <span class="text-emerald-400 truncate">ซิงค์แล้ว: ${this.escapeAttr(this.currentUser?.email || '')}</span>
                    <button onclick="window.salepageStudio.signOutUser()" class="text-[#a89c9c] hover:text-white whitespace-nowrap shrink-0 ml-2">ออก</button>
                  </div>
                `
            }

            <div class="space-y-2.5 pt-1">
              ${this.orders.length === 0 ? '<p class="text-xs text-[#8e8080] py-4 text-center">ยังไม่มีคำสั่งซื้อ</p>' : ''}
              ${this.orders
                .map(
                  (ord) => `
                <div class="p-3 rounded-xl bg-[#140808] border border-white/[0.08] text-xs space-y-1.5">
                  <div class="flex items-center justify-between">
                    <span class="font-mono text-[11px] font-semibold text-[#ff5c5c]">${this.escapeAttr(ord.id)}</span>
                    <span class="text-[11px] ${ord.status === 'confirmed' ? 'text-emerald-400' : 'text-amber-400'}">
                      ${ord.status === 'confirmed' ? 'ยืนยันแล้ว' : 'รอยืนยัน COD'}
                    </span>
                  </div>
                  <div class="font-semibold text-white">${this.escapeAttr(ord.customerName)}</div>
                  <div class="text-[#b0a4a4] text-[11px] font-mono tabular-nums">${this.escapeAttr(ord.phone)}</div>
                  <div class="text-[#9b8d8d] text-[11px] line-clamp-1">${this.escapeAttr(ord.address)}</div>
                  <div class="pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
                    <span class="text-[#d9cfcf] truncate">${this.escapeAttr(ord.packageName)}</span>
                    <span class="font-bold font-mono tabular-nums text-white shrink-0 ml-2">฿${ord.amount.toLocaleString('th-TH')}</span>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        `;
    }
  }

  private renderCanvasArea(): string {
    const maxWidth =
      this.currentDevice === 'mobile'
        ? 'max-w-[375px]'
        : this.currentDevice === 'tablet'
          ? 'max-w-[680px]'
          : 'max-w-[960px]';
    const maxHeight =
      this.currentDevice === 'mobile'
        ? '760px'
        : this.currentDevice === 'tablet'
          ? '820px'
          : '840px';

    const theme = this.activeTemplate.theme;
    const isDark = Boolean(theme.isDark);
    const hasFloatingBar = this.activeTemplate.blocks.some((b) => b.type === 'floatingBar' && b.visible);

    return `
      <main class="flex-1 bg-[#070303] overflow-hidden p-3 md:p-4 flex justify-center items-center relative">
        <div
          class="w-full ${maxWidth} h-full min-h-0 transition-all duration-200 shadow-2xl overflow-hidden flex flex-col relative ${this.currentDevice === 'mobile' ? 'rounded-[28px] border-[6px] border-[#211a1a]' : 'rounded-2xl border border-white/10'}"
          style="background-color: ${theme.backgroundColor}; color: ${theme.textColor}; max-height: ${maxHeight}; ${isDark ? 'box-shadow: 0 20px 60px rgba(0,0,0,0.75), 0 0 40px ' + theme.primaryColor + '1e;' : ''}"
        >
          <div class="flex-1 min-h-0 overflow-y-auto flex flex-col ${hasFloatingBar ? 'pb-0' : 'pb-6'}">
            ${this.renderActiveBlocks()}
          </div>
        </div>
      </main>
    `;
  }

  private renderActiveBlocks(): string {
    return this.activeTemplate.blocks
      .filter((b) => b.visible)
      .map((block) => {
        const isSelected = this.selectedBlockId === block.id;
        const isFloating = block.type === 'floatingBar';
        return `
          <div class="relative group/block transition-all ${isFloating ? 'mt-auto sticky bottom-0 z-20' : ''} ${isSelected ? 'ring-2 ring-[#e51919] ring-inset z-30' : ''}" data-block-id="${block.id}" onclick="window.salepageStudio.selectBlock('${block.id}')">
            ${
              !this.isPreviewMode
                ? `
              <div class="absolute ${isFloating ? '-top-7 right-2' : 'top-2 right-2'} hidden group-hover/block:flex items-center gap-1 bg-[#0d0505]/95 border border-white/15 rounded-lg p-1 text-xs text-white z-30 shadow-md">
                <span class="text-[10px] text-[#b0a4a4] px-1.5 font-mono">${block.type}</span>
                <button onclick="event.stopPropagation(); window.salepageStudio.selectBlock('${block.id}')" class="p-1 hover:text-[#ff4d4d]" title="แก้ไข"><i class="fa-solid fa-pen"></i></button>
                <button onclick="event.stopPropagation(); window.salepageStudio.deleteBlock('${block.id}')" class="p-1 hover:text-[#ff4d4d]" title="ลบ"><i class="fa-solid fa-trash"></i></button>
              </div>`
                : ''
            }
            ${this.renderBlockComponent(block)}
          </div>
        `;
      })
      .join('');
  }

  private renderBlockComponent(block: SalepageBlock): string {
    const theme = this.activeTemplate.theme;
    const isDark = Boolean(theme.isDark);
    const surface = theme.cardBgColor;
    const muted = theme.mutedTextColor;
    const borderCol = isDark ? 'rgba(255,255,255,0.1)' : '#e5e7eb';

    switch (block.type) {
      case 'header': {
        const logoHref = normalizeUserUrl(block.logoUrl || '');
        const annHref = normalizeUserUrl(block.announcementUrl || '');
        const logoEl = logoHref
          ? `<a href="${this.escapeAttr(logoHref)}" ${logoHref.startsWith('#') ? `onclick="event.stopPropagation(); pixelTracker.track('ViewContent', { content_name: '${this.escapeAttr(block.logoText)}', target_url: '${this.escapeAttr(logoHref)}' }); const t=document.getElementById('${this.escapeAttr(logoHref.slice(1))}'); if(t){event.preventDefault(); t.scrollIntoView({behavior:'smooth'});}"` : `target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('ViewContent', { content_name: '${this.escapeAttr(block.logoText)}', target_url: '${this.escapeAttr(logoHref)}' })"`} class="font-bold tracking-wide whitespace-nowrap shrink-0 hover:underline">${this.escapeAttr(block.logoText)}</a>`
          : `<span class="font-bold tracking-wide whitespace-nowrap shrink-0">${this.escapeAttr(block.logoText)}</span>`;
        const annEl = annHref
          ? `<a href="${this.escapeAttr(annHref)}" ${annHref.startsWith('#') ? `onclick="event.stopPropagation(); pixelTracker.track('ViewContent', { content_name: '${this.escapeAttr(block.announcementText)}', target_url: '${this.escapeAttr(annHref)}' }); const t=document.getElementById('${this.escapeAttr(annHref.slice(1))}'); if(t){event.preventDefault(); t.scrollIntoView({behavior:'smooth'});}"` : `target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('ViewContent', { content_name: '${this.escapeAttr(block.announcementText)}', target_url: '${this.escapeAttr(annHref)}' })"`} class="truncate opacity-85 hover:opacity-100 hover:underline text-center min-w-0">${this.escapeAttr(block.announcementText)}</a>`
          : `<span class="truncate opacity-80 text-center min-w-0">${this.escapeAttr(block.announcementText)}</span>`;
        return `
          <header class="py-2.5 px-3.5 text-[11px] font-medium sticky top-0 z-10 overflow-hidden" style="background-color: ${block.bgColor}; color: ${block.textColor}; border-bottom: 1px solid ${borderCol};">
            <div class="flex items-center justify-between gap-2 min-w-0">
              ${logoEl}
              ${annEl}
              ${
                block.showPhone
                  ? `<a href="tel:${this.escapeAttr(block.phoneNumber)}" onclick="event.stopPropagation(); pixelTracker.track('Contact', { type: 'phone', number: '${this.escapeAttr(block.phoneNumber)}', target_url: 'tel:${this.escapeAttr(block.phoneNumber)}' })" class="font-semibold hover:underline whitespace-nowrap shrink-0 font-mono tabular-nums">${this.escapeAttr(block.phoneNumber)}</a>`
                  : ''
              }
            </div>
          </header>
        `;
      }

      case 'quickLinks': {
        const safeAvatar = sanitizeMediaUrl(this.profileImageUrl);
        const avatarHtml = safeAvatar
          ? `<img src="${this.escapeAttr(safeAvatar)}" alt="${this.escapeAttr(block.storeName)}" class="w-16 h-16 mx-auto rounded-full object-cover shadow-lg mb-3 border-2" style="border-color: ${theme.primaryColor};" />`
          : `<div class="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center font-heading font-extrabold text-3xl shadow-lg mb-3" style="background-color: ${isDark ? '#fafafa' : theme.primaryColor}; color: ${isDark ? theme.primaryColor : '#ffffff'};">${this.escapeAttr(block.logoText)}</div>`;
        return `
          <section class="px-5 py-6 text-center" style="background: ${isDark ? `radial-gradient(100% 70% at 50% 0%, ${theme.primaryColor}34 0%, ${theme.backgroundColor} 70%)` : theme.backgroundColor};">
            ${avatarHtml}
            <h1 class="text-xl font-bold font-heading mb-1 leading-tight" style="color: ${theme.textColor};">${this.escapeAttr(block.storeName)}</h1>
            <p class="text-xs mb-5 max-w-[260px] mx-auto leading-relaxed" style="color: ${muted};">${this.escapeAttr(block.storeTagline)}</p>
            <div class="space-y-2 max-w-[320px] mx-auto">
              ${block.links
                .map((link) => {
                  const isPrimary = link.style === 'primary';
                  const iconClass = link.icon.includes('fa-brands') ? link.icon : `fa-solid ${link.icon}`;
                  const normalized = normalizeUserUrl(link.url);
                  const isExternal = Boolean(normalized && !normalized.startsWith('#'));
                  const btnStyle = isPrimary
                    ? `background: linear-gradient(180deg, ${theme.accentColor} 0%, ${theme.primaryColor} 100%); color: #fff; box-shadow: 0 8px 22px ${theme.primaryColor}40;`
                    : `background: ${isDark ? 'rgba(30, 10, 10, 0.72)' : '#f8fafc'}; border: 1px solid ${borderCol}; color: ${theme.textColor};`;
                  const inner = `
                    <span class="flex items-center gap-2.5 text-left min-w-0">
                      <span class="w-8 h-8 rounded-lg flex items-center justify-center text-sm shrink-0" style="background-color: ${isPrimary ? 'rgba(255,255,255,0.2)' : theme.primaryColor + '22'}; color: ${isPrimary ? '#fff' : theme.primaryColor};">
                        <i class="${iconClass}"></i>
                      </span>
                      <span class="min-w-0">
                        <span class="block truncate leading-tight">${this.escapeAttr(link.label)}</span>
                        ${link.sublabel ? `<span class="block text-[10px] font-normal opacity-75 truncate mt-0.5">${this.escapeAttr(link.sublabel)}</span>` : ''}
                      </span>
                    </span>
                    <i class="fa-solid ${isExternal ? 'fa-arrow-up-right-from-square' : 'fa-chevron-right'} text-[11px] opacity-70 shrink-0 ml-2"></i>
                  `;
                  if (isExternal) {
                    return `
                    <a
                      href="${this.escapeAttr(normalized)}"
                      target="_blank"
                      rel="noopener noreferrer"
                      onclick="event.stopPropagation(); pixelTracker.track('${link.eventName}', { content_name: '${this.escapeAttr(link.label)}', target_url: '${this.escapeAttr(normalized)}' }, 'button_click')"
                      class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-semibold text-[13px] transition-transform active:scale-[0.99]"
                      style="${btnStyle}"
                    >${inner}</a>`;
                  }
                  return `
                  <button
                    type="button"
                    onclick="event.stopPropagation(); window.salepageStudio.triggerQuickLink('${link.eventName}', '${this.escapeAttr(link.label)}', '${this.escapeAttr(normalized || '#liveOrderFormSection')}')"
                    class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-semibold text-[13px] transition-transform active:scale-[0.99]"
                    style="${btnStyle}"
                  >${inner}</button>`;
                })
                .join('')}
            </div>
            ${block.footerCredit ? `<p class="text-[10px] mt-4 opacity-50">${this.escapeAttr(block.footerCredit)}</p>` : ''}
          </section>
        `;
      }

      case 'hero': {
        const heroHref = normalizeUserUrl(block.ctaUrl || '');
        const heroEvent = block.ctaEvent || 'InitiateCheckout';
        const heroIsExternal = Boolean(heroHref && !heroHref.startsWith('#'));
        return `
          <section class="p-6 text-center" style="background-color: ${theme.backgroundColor};">
            ${block.badge ? `<p class="text-xs font-medium mb-2" style="color: ${theme.primaryColor};">${this.escapeAttr(block.badge)}</p>` : ''}
            <h1 class="text-2xl sm:text-3xl font-bold font-heading leading-tight mb-3" style="color: ${theme.textColor};">
              ${this.escapeAttr(block.headline)}
            </h1>
            <p class="text-sm mb-5 leading-relaxed" style="color: ${muted};">
              ${this.escapeAttr(block.subheadline)}
            </p>
            <div class="mb-6">
              ${renderInlineMedia({
                url: block.heroImageUrl,
                alt: block.headline,
                mediaType: block.heroMediaType || 'auto',
                aspectRatio: block.heroAspectRatio || 'auto',
                objectFit: block.heroObjectFit || 'contain',
                autoplay: true,
                loop: true,
                muted: true,
                controls: true,
                rounded: true,
                surfaceColor: surface,
                borderColor: borderCol,
                mutedColor: muted,
              })}
            </div>
            ${
              heroIsExternal
                ? `<a href="${this.escapeAttr(heroHref)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('${heroEvent}', { content_name: '${this.escapeAttr(block.ctaText)}', target_url: '${this.escapeAttr(heroHref)}', value: 890, currency: 'THB' }, 'button_click')" class="w-full py-3.5 px-6 rounded-xl font-bold text-base text-white shadow-lg transition active:scale-95 flex items-center justify-center gap-2" style="background-color: ${theme.primaryColor}">${this.escapeAttr(block.ctaText)}</a>`
                : `<button onclick="event.stopPropagation(); window.salepageStudio.triggerHeroCta('${heroEvent}', '${this.escapeAttr(block.ctaText)}', '${this.escapeAttr(heroHref || '#liveOrderFormSection')}')" class="w-full py-3.5 px-6 rounded-xl font-bold text-base text-white shadow-lg transition active:scale-95" style="background-color: ${theme.primaryColor}">${this.escapeAttr(block.ctaText)}</button>`
            }
            <p class="text-xs mt-2.5" style="color: ${muted};">${this.escapeAttr(block.ctaSubtext)}</p>
            <div class="mt-5 pt-4 flex flex-col gap-2 text-left" style="border-top: 1px solid ${borderCol};">
              ${block.trustPoints.map((pt) => `<div class="flex items-center text-xs"><i class="fa-solid fa-circle-check mr-2" style="color: ${theme.primaryColor};"></i> ${this.escapeAttr(pt)}</div>`).join('')}
            </div>
          </section>
        `;
      }

      case 'countdown': {
        const promoHref = normalizeUserUrl(block.promoUrl || '');
        const promoLabel = block.promoLinkText || 'รับสิทธิ์โปรโมชั่นนี้เลย';
        return `
          <section class="p-4 mx-4 my-3 rounded-2xl text-center" style="background-color: ${surface}; border: 1px solid ${borderCol};">
            <div class="text-xs font-semibold mb-2.5">${this.escapeAttr(block.urgencyText)}</div>
            <div class="flex justify-center items-center gap-2 mb-3">
              <div class="rounded-lg px-3 py-1.5 font-bold font-mono tabular-nums text-xl" style="background-color: ${isDark ? '#070303' : '#111827'}; color: #fff;"><span id="live-cd-h">${String(block.hours).padStart(2, '0')}</span><span class="text-[10px] block font-sans font-normal opacity-60">ชม.</span></div>
              <span class="font-bold text-lg opacity-50">:</span>
              <div class="rounded-lg px-3 py-1.5 font-bold font-mono tabular-nums text-xl" style="background-color: ${isDark ? '#070303' : '#111827'}; color: #fff;"><span id="live-cd-m">${String(block.minutes).padStart(2, '0')}</span><span class="text-[10px] block font-sans font-normal opacity-60">นาที</span></div>
              <span class="font-bold text-lg opacity-50">:</span>
              <div class="rounded-lg px-3 py-1.5 font-bold font-mono tabular-nums text-xl" style="background-color: ${isDark ? '#070303' : '#111827'}; color: #fff;"><span id="live-cd-s">${String(block.seconds).padStart(2, '0')}</span><span class="text-[10px] block font-sans font-normal opacity-60">วิ</span></div>
            </div>
            <div class="w-full h-2 rounded-full overflow-hidden" style="background-color: ${isDark ? 'rgba(255,255,255,0.1)' : '#e5e7eb'};">
              <div class="h-full rounded-full" style="width: ${block.claimedPercent}%; background-color: ${theme.primaryColor};"></div>
            </div>
            <div class="flex justify-between text-[11px] mt-1.5" style="color: ${muted};">
              <span>สั่งซื้อแล้ว ${block.claimedPercent}%</span>
              <span class="font-semibold" style="color: ${theme.accentColor};">เหลือ ${block.stockLeft} ชุด</span>
            </div>
            ${
              promoHref
                ? promoHref.startsWith('#')
                  ? `<button type="button" onclick="event.stopPropagation(); window.salepageStudio.triggerQuickLink('InitiateCheckout', '${this.escapeAttr(promoLabel)}', '${this.escapeAttr(promoHref)}')" class="mt-3 w-full py-2 px-4 rounded-xl text-xs font-bold text-white transition active:scale-95" style="background-color: ${theme.primaryColor};">${this.escapeAttr(promoLabel)}</button>`
                  : `<a href="${this.escapeAttr(promoHref)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('InitiateCheckout', { content_name: '${this.escapeAttr(promoLabel)}', target_url: '${this.escapeAttr(promoHref)}' }, 'button_click')" class="mt-3 w-full py-2 px-4 rounded-xl text-xs font-bold text-white transition active:scale-95 flex items-center justify-center gap-1.5" style="background-color: ${theme.primaryColor};"><span>${this.escapeAttr(promoLabel)}</span><i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i></a>`
                : ''
            }
          </section>
        `;
      }

      case 'features':
        return `
          <section class="p-6" style="background-color: ${theme.backgroundColor};">
            <h2 class="text-xl font-bold font-heading text-center mb-1">${this.escapeAttr(block.headline)}</h2>
            <p class="text-xs text-center mb-5" style="color: ${muted};">${this.escapeAttr(block.description)}</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${block.features
                .map(
                  (f) => `
                <div class="p-4 rounded-xl" style="background-color: ${surface}; border: 1px solid ${borderCol};">
                  <div class="w-9 h-9 rounded-lg flex items-center justify-center text-white mb-3 text-sm" style="background-color: ${theme.primaryColor}">
                    <i class="fa-solid ${f.icon}"></i>
                  </div>
                  <h4 class="font-semibold text-sm mb-1">${this.escapeAttr(f.title)}</h4>
                  <p class="text-xs leading-relaxed" style="color: ${muted};">${this.escapeAttr(f.description)}</p>
                </div>`
                )
                .join('')}
            </div>
          </section>
        `;

      case 'video':
        return renderResponsiveMediaBlock(block, {
          bgColor: theme.backgroundColor,
          surfaceColor: surface,
          textColor: theme.textColor,
          mutedColor: muted,
          borderColor: borderCol,
        });

      case 'pricing':
        return `
          <section class="p-6" id="pricingSection" style="background-color: ${theme.backgroundColor};">
            <h2 class="text-xl font-bold font-heading text-center mb-1">${this.escapeAttr(block.headline)}</h2>
            <p class="text-xs text-center mb-5" style="color: ${muted};">${this.escapeAttr(block.subheadline)}</p>
            <div class="space-y-3">
              ${block.tiers
                .map(
                  (tier) => `
                <div class="p-4 rounded-2xl transition cursor-pointer" style="background-color: ${surface}; border: 1px solid ${tier.isPopular ? theme.primaryColor : borderCol};" onclick="event.stopPropagation(); window.salepageStudio.selectPricingTier('${tier.id}', '${this.escapeAttr(tier.name)}', ${tier.price})">
                  <div class="flex items-start justify-between mb-3 gap-3">
                    <div>
                      ${tier.badge ? `<p class="text-[11px] font-semibold mb-0.5" style="color: ${theme.primaryColor};">${this.escapeAttr(tier.badge)}</p>` : ''}
                      <h3 class="font-bold text-sm sm:text-base">${this.escapeAttr(tier.name)}</h3>
                      <p class="text-xs mt-0.5" style="color: ${muted};">${this.escapeAttr(tier.description)}</p>
                    </div>
                    <div class="text-right shrink-0">
                      <div class="text-xl font-bold font-mono tabular-nums" style="color: ${theme.primaryColor}">฿${tier.price.toLocaleString('th-TH')}</div>
                      <div class="text-[11px] line-through font-mono tabular-nums opacity-50">฿${tier.originalPrice.toLocaleString('th-TH')}</div>
                    </div>
                  </div>
                  <ul class="text-xs space-y-1.5 mb-4 pt-3" style="border-top: 1px solid ${borderCol}; color: ${muted};">
                    ${tier.items.map((item) => `<li class="flex items-center"><i class="fa-solid fa-check mr-2 text-[10px]" style="color: ${theme.primaryColor};"></i> ${this.escapeAttr(item)}</li>`).join('')}
                  </ul>
                  <button class="w-full py-2.5 rounded-xl font-semibold text-xs sm:text-sm text-white transition active:scale-95" style="background-color: ${tier.isPopular ? theme.primaryColor : isDark ? '#2a1616' : '#1f2937'}">
                    เลือกแพ็กเกจนี้
                  </button>
                </div>`
                )
                .join('')}
            </div>
          </section>
        `;

      case 'reviews':
        return `
          <section class="p-6" style="background-color: ${theme.backgroundColor}; border-top: 1px solid ${borderCol};">
            <h2 class="text-xl font-bold font-heading text-center mb-1">${this.escapeAttr(block.headline)}</h2>
            <p class="text-xs text-center mb-5" style="color: ${muted};">คะแนนเฉลี่ย ${block.averageRating}/5 จาก ${block.totalReviews.toLocaleString('th-TH')} รีวิว</p>
            <div class="space-y-3">
              ${block.reviews
                .map(
                  (rev) => `
                <div class="p-4 rounded-xl" style="background-color: ${surface}; border: 1px solid ${borderCol};">
                  <div class="flex items-center justify-between mb-2">
                    <div class="flex items-center gap-2.5">
                      <img src="${rev.avatar}" alt="${this.escapeAttr(rev.name)}" referrerpolicy="no-referrer" class="w-8 h-8 rounded-full object-cover" onerror="this.style.display='none';" />
                      <div>
                        <span class="font-semibold text-xs block">${this.escapeAttr(rev.name)}</span>
                        <span class="text-[10px]" style="color: ${muted};">${this.escapeAttr(rev.date)} · ผู้ซื้อจริง</span>
                      </div>
                    </div>
                  </div>
                  <p class="text-xs leading-relaxed" style="color: ${muted};">${this.escapeAttr(rev.reviewText)}</p>
                </div>`
                )
                .join('')}
            </div>
          </section>
        `;

      case 'orderForm':
        return `
          <section class="p-6" id="liveOrderFormSection" style="background-color: ${surface}; border-top: 1px solid ${borderCol};">
            <div class="text-center mb-5">
              <p class="text-xs font-medium mb-1" style="color: ${theme.primaryColor};">เก็บเงินปลายทาง · ส่งฟรีทั่วไทย</p>
              <h2 class="text-xl font-bold font-heading">${this.escapeAttr(block.headline)}</h2>
              <p class="text-xs mt-1" style="color: ${muted};">${this.escapeAttr(block.subheadline)}</p>
            </div>

            <form id="studioOrderForm" onsubmit="event.preventDefault(); window.salepageStudio.handleLiveOrderSubmit(this)" class="space-y-4">
              <div class="space-y-2">
                <label class="block text-xs font-semibold">1. เลือกแพ็กเกจ</label>
                <div class="space-y-2">
                  <label class="flex items-center justify-between p-3 rounded-xl cursor-pointer" style="border: 1px solid ${borderCol}; background-color: ${theme.backgroundColor};">
                    <span class="flex items-center gap-2.5">
                      <input type="radio" name="orderPkg" value="1" data-name="ชุดทดลอง 1 เซ็ต" data-price="490" />
                      <span class="text-xs sm:text-sm">ชุดทดลอง (1 เซ็ต)</span>
                    </span>
                    <span class="font-bold font-mono tabular-nums text-xs sm:text-sm">฿490</span>
                  </label>
                  <label class="flex items-center justify-between p-3 rounded-xl cursor-pointer" style="border: 1px solid ${theme.primaryColor}; background-color: ${theme.backgroundColor};">
                    <span class="flex items-center gap-2.5">
                      <input type="radio" name="orderPkg" value="2" data-name="ชุดขายดี 2 แถม 1" data-price="890" checked />
                      <span class="text-xs sm:text-sm font-semibold">ชุดขายดี 2 แถม 1</span>
                    </span>
                    <span class="font-bold font-mono tabular-nums text-sm" style="color: ${theme.primaryColor};">฿890</span>
                  </label>
                  <label class="flex items-center justify-between p-3 rounded-xl cursor-pointer" style="border: 1px solid ${borderCol}; background-color: ${theme.backgroundColor};">
                    <span class="flex items-center gap-2.5">
                      <input type="radio" name="orderPkg" value="3" data-name="ชุดคุ้มสุด 3 แถม 2" data-price="1290" />
                      <span class="text-xs sm:text-sm">ชุดคุ้มสุด 3 แถม 2</span>
                    </span>
                    <span class="font-bold font-mono tabular-nums text-xs sm:text-sm">฿1,290</span>
                  </label>
                </div>
              </div>

              <div class="space-y-2.5">
                <label class="block text-xs font-semibold">2. ข้อมูลจัดส่งสินค้า</label>
                <input type="text" name="customerName" required placeholder="ชื่อ-นามสกุล ผู้รับสินค้า" value="คุณสมศักดิ์ สุขใจ" class="w-full px-3.5 py-2.5 text-sm rounded-xl focus:outline-none" style="border: 1px solid ${borderCol}; background-color: ${theme.backgroundColor}; color: ${theme.textColor};" />
                <input type="tel" name="customerPhone" required placeholder="เบอร์โทรศัพท์ติดต่อ" value="082-345-6789" class="w-full px-3.5 py-2.5 text-sm rounded-xl focus:outline-none font-mono" style="border: 1px solid ${borderCol}; background-color: ${theme.backgroundColor}; color: ${theme.textColor};" />
                <textarea name="customerAddress" required rows="3" placeholder="ที่อยู่จัดส่งครบถ้วน" class="w-full px-3.5 py-2.5 text-sm rounded-xl focus:outline-none" style="border: 1px solid ${borderCol}; background-color: ${theme.backgroundColor}; color: ${theme.textColor};">88/9 หมู่บ้านพฤกษาลดา ถ.รามอินทรา คันนายาว กทม. 10230</textarea>
              </div>

              <button type="submit" class="w-full py-3.5 rounded-xl font-bold text-sm sm:text-base text-white shadow-lg transition active:scale-95" style="background-color: ${theme.primaryColor}">
                ${this.escapeAttr(block.submitButtonText)}
              </button>
            </form>
          </section>
        `;

      case 'faq':
        return `
          <section class="p-6" style="background-color: ${theme.backgroundColor};">
            <h2 class="text-xl font-bold font-heading text-center mb-5">${this.escapeAttr(block.headline)}</h2>
            <div class="space-y-2.5">
              ${block.faqs
                .map(
                  (faq) => `
                <details class="p-4 rounded-xl group" style="background-color: ${surface}; border: 1px solid ${borderCol};">
                  <summary class="font-semibold text-sm cursor-pointer list-none flex justify-between items-center">
                    <span>${this.escapeAttr(faq.question)}</span>
                    <i class="fa-solid fa-chevron-down text-xs opacity-60 group-open:rotate-180 transition-transform"></i>
                  </summary>
                  <p class="text-xs mt-2.5 pt-2.5 leading-relaxed" style="border-top: 1px solid ${borderCol}; color: ${muted};">${this.escapeAttr(faq.answer)}</p>
                </details>`
                )
                .join('')}
            </div>
          </section>
        `;

      case 'floatingBar': {
        const layout = block.layout || 'split';
        const leftText = block.leftButtonText || 'แชท LINE';
        const leftColor = block.leftButtonColor || '#00C853';
        const leftEvent = block.leftButtonEvent || 'Contact';
        const rightText = block.buttonText || 'สั่งซื้อทันที';
        const rightColor = block.rightButtonColor || theme.primaryColor;
        const rightUrl = block.rightButtonUrl || '#liveOrderFormSection';
        const rightEvent = block.rightButtonEvent || 'InitiateCheckout';
        const safeLineUrl = sanitizeMediaUrl(block.lineButtonUrl) || 'https://line.me';
        const barBg = isDark ? 'rgba(13, 5, 5, 0.96)' : 'rgba(255, 255, 255, 0.97)';
        const mediaStrip = block.mediaUrl
          ? `<div class="mb-2">${renderInlineMedia({
              url: block.mediaUrl,
              alt: 'Floating bar media',
              mediaType: block.mediaType || 'auto',
              aspectRatio: block.mediaAspectRatio || 'auto',
              objectFit: block.mediaObjectFit || 'contain',
              autoplay: true,
              loop: true,
              muted: true,
              controls: false,
              rounded: true,
              surfaceColor: surface,
              borderColor: borderCol,
              maxHeightClass: 'max-h-24 mx-auto',
            })}</div>`
          : '';
        const rightAction = rightUrl.startsWith('#')
          ? `<button type="button" onclick="event.stopPropagation(); pixelTracker.track('${this.escapeAttr(rightEvent)}', { content_name: '${this.escapeAttr(rightText)}', target_url: '${this.escapeAttr(rightUrl)}' }, 'button_click'); window.salepageStudio.scrollToLiveOrderForm('${this.escapeAttr(rightText)}', 890)" class="w-full py-3 px-3 rounded-xl font-bold text-xs sm:text-sm text-white shadow-md active:scale-95 transition whitespace-nowrap truncate" style="background-color: ${rightColor}">${this.escapeAttr(rightText)}</button>`
          : `<a href="${this.escapeAttr(sanitizeMediaUrl(rightUrl) || '#liveOrderFormSection')}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('${this.escapeAttr(rightEvent)}', { content_name: '${this.escapeAttr(rightText)}', target_url: '${this.escapeAttr(rightUrl)}' }, 'button_click')" class="w-full py-3 px-3 rounded-xl font-bold text-xs sm:text-sm text-white shadow-md active:scale-95 transition whitespace-nowrap truncate flex items-center justify-center" style="background-color: ${rightColor}">${this.escapeAttr(rightText)}</a>`;

        if (layout === 'classic') {
          return `
            <div class="w-full backdrop-blur-md py-2.5 px-3.5" style="background-color: ${barBg}; border-top: 1px solid ${borderCol};">
              ${mediaStrip}
              <div class="flex items-center justify-between gap-3">
                <div class="flex flex-col min-w-0">
                  <span class="text-[11px]" style="color: ${muted};">โปรโมชั่นวันนี้</span>
                  <span class="text-xs sm:text-sm font-bold truncate">${this.escapeAttr(block.priceText)}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <a href="${this.escapeAttr(safeLineUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('${this.escapeAttr(leftEvent)}', { type: 'line', content_name: '${this.escapeAttr(leftText)}' }, 'button_click')" class="w-9 h-9 text-white rounded-xl hover:opacity-90 transition flex items-center justify-center" style="background-color: ${leftColor}">
                    <i class="fa-brands fa-line text-base"></i>
                  </a>
                  <button type="button" onclick="event.stopPropagation(); pixelTracker.track('${this.escapeAttr(rightEvent)}', { content_name: '${this.escapeAttr(rightText)}' }, 'button_click'); window.salepageStudio.scrollToLiveOrderForm('${this.escapeAttr(rightText)}', 890)" class="py-2 px-4 rounded-xl font-bold text-xs sm:text-sm text-white shadow-md active:scale-95 transition whitespace-nowrap" style="background-color: ${rightColor}">
                    ${this.escapeAttr(rightText)}
                  </button>
                </div>
              </div>
            </div>
          `;
        }

        return `
          <div class="w-full backdrop-blur-md p-2.5" style="background-color: ${barBg}; border-top: 1px solid ${borderCol};">
            ${mediaStrip}
            <div class="grid grid-cols-2 gap-2.5 w-full">
              <a href="${this.escapeAttr(safeLineUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation(); pixelTracker.track('${this.escapeAttr(leftEvent)}', { type: 'line', content_name: '${this.escapeAttr(leftText)}' }, 'button_click')" class="w-full py-3 px-3 rounded-xl font-bold text-xs sm:text-sm text-white shadow-md hover:opacity-95 active:scale-95 transition flex items-center justify-center gap-1.5 whitespace-nowrap truncate" style="background-color: ${leftColor}">
                <span>${this.escapeAttr(leftText)}</span>
              </a>
              ${rightAction}
            </div>
          </div>
        `;
      }

      default:
        return '';
    }
  }

  private renderRightSidebar(): string {
    const counts = pixelTracker.getCounts();
    const logs = pixelTracker.getLogs();
    const activePlatforms = pixelTracker.getActivePlatforms();
    const selectedBlock = this.activeTemplate.blocks.find((b) => b.id === this.selectedBlockId);
    const standardCounterKeys = new Set([
      'PageView',
      'ViewContent',
      'AddToCart',
      'InitiateCheckout',
      'Purchase',
      'Lead',
    ]);
    const extraCustomCounts = Object.entries(counts).filter(
      ([k, v]) => !standardCounterKeys.has(k) && k !== 'Contact' && v > 0
    );

    const isPageSettingsCollapsed = this.collapsedRightSections.has('pageSettings');
    const isInspectorCollapsed = this.collapsedRightSections.has('blockInspector');
    const isCountersCollapsed = this.collapsedRightSections.has('pixelCounters');
    const isLogsCollapsed = this.collapsedRightSections.has('pixelLogs');

    return `
      <aside class="w-80 bg-[#0e0606] border-l border-white/[0.08] flex flex-col shrink-0 z-20">
        <div class="p-3 border-b border-white/[0.08] flex items-center justify-between gap-2 bg-[#090303]">
          <div class="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onclick="window.salepageStudio.openView('home')"
              class="px-2 py-1 rounded-lg bg-[#180a0a] hover:bg-[#e51919] border border-white/10 hover:border-[#e51919] text-white text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              title="กลับหน้าหลัก"
            >
              <i class="fa-solid fa-house text-[10px]"></i>
              <span>กลับหน้าหลัก</span>
            </button>
            <div class="min-w-0">
              <span class="font-bold text-[11px] text-white font-heading block truncate">สถิติ Pixel เรียลไทม์</span>
              <span class="text-[10px] text-[#a89c9c] font-mono block truncate">
                ${activePlatforms.length > 0 ? activePlatforms.map((p) => p.toUpperCase()).join(' · ') : 'ปิดอยู่'}
              </span>
            </div>
          </div>
          <button onclick="pixelTracker.resetCounters()" class="text-[11px] text-[#b0a4a4] hover:text-[#ff4d4d] transition-colors shrink-0">
            รีเซ็ต
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-3 space-y-2.5">
          <!-- Collapsible Page Settings Card (Slug, Domain, Profile Avatar & Copy Ad Link) -->
          <div class="rounded-xl bg-[#120707] border border-white/[0.08] overflow-hidden">
            <button
              type="button"
              onclick="window.salepageStudio.toggleRightSectionCollapse('pageSettings')"
              class="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03] transition-colors text-left"
              aria-expanded="${!isPageSettingsCollapsed}"
            >
              <div class="min-w-0">
                <h4 class="text-xs font-semibold text-white">ตั้งค่าหน้าเว็บ</h4>
                ${
                  isPageSettingsCollapsed
                    ? `<span class="text-[10px] font-mono text-[#ff8a8a] block truncate">/${this.escapeAttr(this.getEffectiveSlug())}</span>`
                    : ''
                }
              </div>
              <i class="fa-solid fa-chevron-down text-[10px] text-[#a89c9c] shrink-0 transition-transform duration-200 ${isPageSettingsCollapsed ? '-rotate-90' : ''}"></i>
            </button>

            ${
              !isPageSettingsCollapsed
                ? `
            <div class="px-3 pb-3 pt-2 border-t border-white/[0.06] space-y-3 text-xs">
              <div>
                <label class="block text-[#fafafa] font-semibold mb-1.5">ลิงก์หน้าเว็บ (slug ของตัวเอง)</label>
                <div class="flex items-center rounded-xl bg-[#090303] border border-white/15 focus-within:border-[#e51919] px-3 py-2 gap-0.5 overflow-hidden">
                  <span class="text-[#8e8080] font-mono text-xs shrink-0">${this.escapeAttr(this.pageDomain)}/</span>
                  <input
                    id="pageSlugInput"
                    type="text"
                    maxlength="50"
                    value="${this.escapeAttr(this.pageSlug)}"
                    placeholder="newpro"
                    oninput="this.value = this.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 50)"
                    onchange="window.salepageStudio.updatePageSlug(this.value)"
                    class="w-full bg-transparent text-white font-semibold font-mono text-xs focus:outline-none min-w-0"
                  />
                </div>
                <p class="text-[10px] text-[#8e8080] mt-1 leading-relaxed">
                  ภาษาอังกฤษเท่านั้น (a-z, 0-9, ขีด -) จำกัด 50 ตัวอักษร — เว้นว่างระบบจะสร้างจากชื่อหน้าให้
                </p>
              </div>

              <div>
                <label class="block text-[#fafafa] font-semibold mb-1.5">โดเมนของหน้านี้</label>
                <select
                  onchange="window.salepageStudio.updatePageDomain(this.value)"
                  class="w-full rounded-xl bg-[#090303] border border-white/15 focus:border-[#e51919] focus:outline-none px-3 py-2 text-white font-medium text-xs"
                >
                  <option value="xlinkx.click" ${this.pageDomain === 'xlinkx.click' ? 'selected' : ''}>xlinkx.click</option>
                  <option value="xlinkx.xyz" ${this.pageDomain === 'xlinkx.xyz' ? 'selected' : ''}>xlinkx.xyz</option>
                  <option value="shop.xlinkx.click" ${this.pageDomain === 'shop.xlinkx.click' ? 'selected' : ''}>shop.xlinkx.click</option>
                  <option value="promo.xlinkx.click" ${this.pageDomain === 'promo.xlinkx.click' ? 'selected' : ''}>promo.xlinkx.click</option>
                </select>
                <p class="text-[10px] text-[#8e8080] mt-1 leading-relaxed">
                  ลูกค้าเปิดหน้ารวมลิ้งของคุณผ่านโดเมนที่เลือก — เปลี่ยนได้ตลอด
                </p>
              </div>

              <div>
                <label class="block text-[#fafafa] font-semibold mb-1.5">รูปโปรไฟล์</label>
                <div class="flex items-start gap-3">
                  <div class="w-12 h-12 rounded-full overflow-hidden shrink-0 border border-white/15 bg-[#1b0b0b] flex items-center justify-center">
                    ${
                      sanitizeMediaUrl(this.profileImageUrl)
                        ? `<img src="${this.escapeAttr(sanitizeMediaUrl(this.profileImageUrl))}" alt="Profile" class="w-full h-full object-cover" />`
                        : '<span class="text-base font-extrabold font-heading text-[#e51919]">X</span>'
                    }
                  </div>
                  <div class="flex-1 min-w-0 space-y-1">
                    <div class="flex items-center gap-2">
                      <label class="px-2.5 py-1 rounded-lg bg-[#160a0a] hover:bg-[#261010] border border-white/15 text-white text-[11px] font-medium cursor-pointer flex items-center gap-1.5 transition-colors whitespace-nowrap">
                        <i class="fa-solid fa-arrow-up-from-bracket text-[10px]"></i>
                        <span>อัปโหลดรูป</span>
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp" onchange="window.salepageStudio.handleProfileImageUpload(event)" class="hidden" />
                      </label>
                      <button
                        type="button"
                        onclick="window.salepageStudio.removeProfileImage()"
                        ${this.profileImageUrl ? '' : 'disabled'}
                        class="px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${this.profileImageUrl ? 'text-[#d9cfcf] hover:text-[#ff4d4d]' : 'text-[#5e5151] cursor-not-allowed'}"
                      >
                        <i class="fa-regular fa-trash-can text-[10px]"></i>
                        <span>ลบรูป</span>
                      </button>
                    </div>
                    <p class="text-[10px] text-[#8e8080] leading-relaxed">
                      รองรับ JPG, PNG, WEBP, GIF, AVIF, BMP · ไม่เกิน 5MB · แนะนำ 400×400px
                    </p>
                  </div>
                </div>
              </div>

              <div class="pt-1 space-y-1.5">
                <div class="px-2.5 py-1.5 rounded-lg bg-[#090303] border border-white/10 font-mono text-[11px] text-[#ff9a9a] truncate" title="${this.escapeAttr(this.getAdDestinationUrl())}">
                  ${this.escapeAttr(this.getAdDestinationUrl())}
                </div>
                <button
                  id="btnCopyAdUrl"
                  type="button"
                  onclick="window.salepageStudio.copyAdDestinationUrl()"
                  class="w-full py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-2 transition-all ${
                    this.copiedAdLink
                      ? 'bg-emerald-600/25 text-emerald-300 border-emerald-500/50'
                      : 'bg-[#e51919] hover:bg-[#ff2a2a] text-white border-[#e51919]/80 shadow-[0_0_16px_rgba(229,25,25,0.28)]'
                  }"
                >
                  <i class="fa-solid ${this.copiedAdLink ? 'fa-check' : 'fa-copy'}"></i>
                  <span>${this.copiedAdLink ? 'คัดลอกลิงก์ยิงแอดแล้ว' : 'คัดลอกลิงก์ไปยิงแอดปลายทาง'}</span>
                </button>
              </div>
            </div>`
                : ''
            }
          </div>

          ${
            selectedBlock
              ? `
          <!-- Collapsible Selected Block Inspector -->
          <div class="rounded-xl bg-[#120707] border border-[#e51919]/30 overflow-hidden">
            <button
              type="button"
              onclick="window.salepageStudio.toggleRightSectionCollapse('blockInspector')"
              class="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03] transition-colors text-left"
              aria-expanded="${!isInspectorCollapsed}"
            >
              <h4 class="text-xs font-semibold text-white truncate">แก้ไข: ${this.getBlockTitle(selectedBlock)}</h4>
              <i class="fa-solid fa-chevron-down text-[10px] text-[#a89c9c] shrink-0 transition-transform duration-200 ${isInspectorCollapsed ? '-rotate-90' : ''}"></i>
            </button>
            ${
              !isInspectorCollapsed
                ? `
            <div class="px-3 pb-3 pt-2 border-t border-white/[0.06]">
              ${this.renderBlockInspectorFields(selectedBlock)}
            </div>`
                : ''
            }
          </div>`
              : ''
          }

          <!-- Collapsible Counters Grid -->
          <div class="rounded-xl bg-[#120707] border border-white/[0.08] overflow-hidden">
            <button
              type="button"
              onclick="window.salepageStudio.toggleRightSectionCollapse('pixelCounters')"
              class="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03] transition-colors text-left"
              aria-expanded="${!isCountersCollapsed}"
            >
              <div class="flex items-center gap-2 min-w-0">
                <h4 class="text-xs font-semibold text-white">สรุปจำนวนอีเวนต์</h4>
                ${
                  isCountersCollapsed
                    ? `<span class="text-[10px] font-mono tabular-nums text-[#ff8a8a]">PV ${counts.PageView} · Pur ${counts.Purchase}</span>`
                    : ''
                }
              </div>
              <i class="fa-solid fa-chevron-down text-[10px] text-[#a89c9c] shrink-0 transition-transform duration-200 ${isCountersCollapsed ? '-rotate-90' : ''}"></i>
            </button>
            ${
              !isCountersCollapsed
                ? `
            <div class="px-3 pb-3 pt-2 border-t border-white/[0.06]">
              <div class="grid grid-cols-2 gap-1.5 text-xs">
                <div class="p-2 rounded-lg bg-[#150909] border border-white/[0.08]">
                  <div class="text-[10px] text-[#a89c9c]">PageView</div>
                  <div id="stat-PageView" class="text-lg font-bold font-mono tabular-nums text-white mt-0.5">${counts.PageView}</div>
                </div>
                <div class="p-2 rounded-lg bg-[#150909] border border-white/[0.08]">
                  <div class="text-[10px] text-[#a89c9c]">ViewContent</div>
                  <div id="stat-ViewContent" class="text-lg font-bold font-mono tabular-nums text-white mt-0.5">${counts.ViewContent}</div>
                </div>
                <div class="p-2 rounded-lg bg-[#150909] border border-white/[0.08]">
                  <div class="text-[10px] text-[#a89c9c]">AddToCart</div>
                  <div id="stat-AddToCart" class="text-lg font-bold font-mono tabular-nums text-white mt-0.5">${counts.AddToCart}</div>
                </div>
                <div class="p-2 rounded-lg bg-[#150909] border border-white/[0.08]">
                  <div class="text-[10px] text-[#a89c9c]">InitiateCheckout</div>
                  <div id="stat-InitiateCheckout" class="text-lg font-bold font-mono tabular-nums text-white mt-0.5">${counts.InitiateCheckout}</div>
                </div>
                <div class="p-2 rounded-lg bg-[#240a0a] border border-[#e51919]/40">
                  <div class="text-[10px] text-[#ff8585] font-medium">Purchase</div>
                  <div id="stat-Purchase" class="text-lg font-bold font-mono tabular-nums text-[#ff4242] mt-0.5">${counts.Purchase}</div>
                </div>
                <div class="p-2 rounded-lg bg-[#150909] border border-white/[0.08]">
                  <div class="text-[10px] text-[#a89c9c]">Lead</div>
                  <div id="stat-Lead" class="text-lg font-bold font-mono tabular-nums text-emerald-400 mt-0.5">${counts.Lead}</div>
                </div>
                <div class="p-2 rounded-lg bg-[#150909] border border-white/[0.08]">
                  <div class="text-[10px] text-[#a89c9c]">Contact</div>
                  <div id="stat-Contact" class="text-lg font-bold font-mono tabular-nums text-sky-400 mt-0.5">${counts.Contact || 0}</div>
                </div>
                ${extraCustomCounts
                  .map(
                    ([evtKey, val]) => `
                  <div class="p-2 rounded-lg bg-[#101829] border border-[#1877F2]/35">
                    <div class="text-[10px] text-[#8ec1ff] truncate" title="${this.escapeAttr(evtKey)}">${this.escapeAttr(evtKey)}</div>
                    <div id="stat-${this.escapeAttr(evtKey)}" class="text-lg font-bold font-mono tabular-nums text-white mt-0.5">${val}</div>
                  </div>`
                  )
                  .join('')}
              </div>
            </div>`
                : ''
            }
          </div>

          <!-- Collapsible Live Stream Log -->
          <div class="rounded-xl bg-[#120707] border border-white/[0.08] overflow-hidden">
            <button
              type="button"
              onclick="window.salepageStudio.toggleRightSectionCollapse('pixelLogs')"
              class="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03] transition-colors text-left"
              aria-expanded="${!isLogsCollapsed}"
            >
              <div class="flex items-center gap-2 min-w-0">
                <h4 class="text-xs font-semibold text-white">ประวัติอีเวนต์ล่าสุด</h4>
                <span class="text-[10px] font-mono tabular-nums text-[#8e8080]">${logs.length}</span>
              </div>
              <i class="fa-solid fa-chevron-down text-[10px] text-[#a89c9c] shrink-0 transition-transform duration-200 ${isLogsCollapsed ? '-rotate-90' : ''}"></i>
            </button>
            ${
              !isLogsCollapsed
                ? `
            <div class="px-3 pb-3 pt-2 border-t border-white/[0.06]">
              <div id="pixelEventLogList" class="space-y-1.5 max-h-56 overflow-y-auto font-mono text-[11px]">
                ${logs.map((log) => this.renderLogItem(log)).join('')}
              </div>
            </div>`
                : ''
            }
          </div>
        </div>
      </aside>
    `;
  }

  private renderLogItem(log: PixelEventLog): string {
    const isPurchase = log.eventName === 'Purchase';
    const targetUrl = typeof log.payload?.target_url === 'string' ? log.payload.target_url : '';
    const eventIdShort = typeof log.payload?.event_id === 'string' ? log.payload.event_id.slice(-5) : '';
    return `
      <div class="p-2 rounded-lg bg-[#140808] border border-white/[0.07]">
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold truncate ${isPurchase ? 'text-[#ff4d4d]' : 'text-white'}">${this.escapeAttr(log.eventName)}</span>
          <span class="text-[10px] text-[#8e8080] tabular-nums shrink-0">${this.escapeAttr(log.timestamp)}</span>
        </div>
        ${log.value ? `<div class="text-[11px] text-[#e5dede] mt-0.5 tabular-nums">฿${log.value.toLocaleString('th-TH')}</div>` : ''}
        ${targetUrl ? `<div class="text-[10px] text-[#ff8a8a] truncate mt-0.5" title="${this.escapeAttr(targetUrl)}">→ ${this.escapeAttr(targetUrl)}</div>` : ''}
        <div class="flex items-center justify-between text-[10px] text-[#8e8080] mt-0.5 gap-2">
          <span class="truncate">${log.platforms ? log.platforms.join(' · ') : 'meta'}</span>
          ${eventIdShort ? `<span class="opacity-60 shrink-0">#${this.escapeAttr(eventIdShort)}</span>` : ''}
        </div>
      </div>
    `;
  }

  private renderBlockInspectorFields(block: SalepageBlock): string {
    const inputClass =
      'w-full bg-[#090303] border border-white/10 rounded-lg p-2 text-white text-xs focus:outline-none focus:border-[#e51919]';

    switch (block.type) {
      case 'header':
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">ชื่อโลโก้ / แบรนด์</label>
              <input type="text" value="${this.escapeAttr(block.logoText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('logoText', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">ลิงก์เมื่อกดโลโก้ (วาง URL เองได้)</label>
              <input type="text" value="${this.escapeAttr(block.logoUrl || '')}" placeholder="https://... หรือ #liveOrderFormSection" onchange="window.salepageStudio.updateCurrentBlockProperty('logoUrl', this.value)" class="${inputClass} font-mono" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">ข้อความแถบประกาศ</label>
              <input type="text" value="${this.escapeAttr(block.announcementText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('announcementText', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">ลิงก์แถบประกาศ (วาง URL เองได้)</label>
              <input type="text" value="${this.escapeAttr(block.announcementUrl || '')}" placeholder="https://lin.ee/... หรือ #pricingSection" onchange="window.salepageStudio.updateCurrentBlockProperty('announcementUrl', this.value)" class="${inputClass} font-mono" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">เบอร์โทรศัพท์</label>
              <input type="text" value="${this.escapeAttr(block.phoneNumber)}" onchange="window.salepageStudio.updateCurrentBlockProperty('phoneNumber', this.value)" class="${inputClass} font-mono" />
            </div>
          </div>
        `;

      case 'quickLinks':
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">ตัวอักษรโลโก้</label>
              <input type="text" value="${this.escapeAttr(block.logoText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('logoText', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">ชื่อร้านค้า</label>
              <input type="text" value="${this.escapeAttr(block.storeName)}" onchange="window.salepageStudio.updateCurrentBlockProperty('storeName', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">คำโปรยสั้น ๆ</label>
              <textarea rows="2" onchange="window.salepageStudio.updateCurrentBlockProperty('storeTagline', this.value)" class="${inputClass}">${this.escapeAttr(block.storeTagline)}</textarea>
            </div>
            <div class="space-y-2.5 pt-2 border-t border-white/[0.08]">
              <div class="flex items-center justify-between">
                <span class="text-[#e5dede] font-semibold">ปุ่มลิงก์ผู้ใช้ (วาง URL เองได้)</span>
                <button type="button" onclick="window.salepageStudio.addQuickLinkItem()" class="text-[11px] text-[#ff6666] hover:text-white flex items-center gap-1">
                  <i class="fa-solid fa-plus text-[9px]"></i> เพิ่มปุ่ม
                </button>
              </div>
              ${block.links
                .map(
                  (link, idx) => `
                <div class="p-2.5 rounded-lg bg-[#140808] border border-white/[0.08] space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="text-[10px] font-semibold text-[#d9cfcf]">ปุ่มที่ ${idx + 1}</span>
                    ${
                      block.links.length > 1
                        ? `<button type="button" onclick="window.salepageStudio.removeQuickLinkItem(${idx})" class="text-[10px] text-[#a89c9c] hover:text-[#ff4d4d]" title="ลบปุ่มนี้"><i class="fa-solid fa-trash-can"></i></button>`
                        : ''
                    }
                  </div>
                  <input type="text" value="${this.escapeAttr(link.label)}" placeholder="ชื่อปุ่ม" onchange="window.salepageStudio.updateQuickLink(${idx}, 'label', this.value)" class="${inputClass}" />
                  <input type="text" value="${this.escapeAttr(link.sublabel || '')}" placeholder="คำอธิบายสั้น (ถ้ามี)" onchange="window.salepageStudio.updateQuickLink(${idx}, 'sublabel', this.value)" class="${inputClass}" />
                  <div>
                    <label class="block text-[10px] text-[#8e8080] mb-0.5">วางลิงก์ปลายทาง (URL / LINE / TikTok / Shopee / #anchor)</label>
                    <input type="text" value="${this.escapeAttr(link.url)}" placeholder="https://lin.ee/... หรือ #liveOrderFormSection" onchange="window.salepageStudio.updateQuickLink(${idx}, 'url', this.value)" class="${inputClass} font-mono" />
                  </div>
                  <div>
                    <label class="block text-[10px] text-[#8e8080] mb-0.5">อีเวนต์ Facebook Pixel ที่นับเมื่อกด (เลือกเองได้)</label>
                    ${this.renderEventSelector(
                      link.eventName,
                      `window.salepageStudio.updateQuickLinkEventSelect(${idx}, this.value)`,
                      `window.salepageStudio.updateQuickLink(${idx}, 'eventName', this.value)`,
                      inputClass
                    )}
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        `;

      case 'hero': {
        const heroType = block.heroMediaType || 'auto';
        const heroRatio = block.heroAspectRatio || 'auto';
        const heroFit = block.heroObjectFit || 'contain';
        const heroEvent = block.ctaEvent || 'InitiateCheckout';
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">หัวข้อหลัก</label>
              <textarea rows="2" onchange="window.salepageStudio.updateCurrentBlockProperty('headline', this.value)" class="${inputClass}">${this.escapeAttr(block.headline)}</textarea>
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">คำบรรยาย</label>
              <textarea rows="3" onchange="window.salepageStudio.updateCurrentBlockProperty('subheadline', this.value)" class="${inputClass}">${this.escapeAttr(block.subheadline)}</textarea>
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">ข้อความปุ่มหลัก</label>
              <input type="text" value="${this.escapeAttr(block.ctaText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('ctaText', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">ลิงก์ปุ่มหลัก (วาง URL เองได้)</label>
              <input type="text" value="${this.escapeAttr(block.ctaUrl || '')}" placeholder="https://... หรือ #liveOrderFormSection" onchange="window.salepageStudio.updateCurrentBlockProperty('ctaUrl', this.value)" class="${inputClass} font-mono" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">อีเวนต์ Facebook Pixel ที่นับเมื่อกดปุ่ม</label>
              ${this.renderEventSelector(
                heroEvent,
                `window.salepageStudio.updateBlockEventSelect('ctaEvent', this.value)`,
                `window.salepageStudio.updateCurrentBlockProperty('ctaEvent', this.value)`,
                inputClass
              )}
            </div>
            <div class="pt-2 border-t border-white/[0.08] space-y-2.5">
              <label class="block text-[#e5dede] font-semibold">สื่อแบนเนอร์ (ภาพ / GIF / วิดีโอ)</label>
              <label class="w-full py-2 px-3 rounded-lg bg-[#1a0b0b] hover:bg-[#2a1212] border border-dashed border-[#e51919]/50 text-[#fafafa] flex items-center justify-center gap-2 cursor-pointer transition-colors">
                <i class="fa-solid fa-cloud-arrow-up text-[#ff4d4d]"></i>
                <span>อัปโหลดภาพ / GIF / วิดีโอ</span>
                <input type="file" accept="image/*,image/gif,video/mp4,video/webm,video/quicktime,video/*" onchange="window.salepageStudio.handleMediaFileUpload(event, '${block.id}', 'heroImageUrl')" class="hidden" />
              </label>
              <input type="text" value="${this.escapeAttr(block.heroImageUrl)}" placeholder="วางลิงก์ภาพ / GIF / MP4 / YouTube" onchange="window.salepageStudio.updateCurrentBlockProperty('heroImageUrl', this.value)" class="${inputClass} font-mono" />
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-[#a89c9c] mb-1 text-[10px]">ประเภทสื่อ</label>
                  <select onchange="window.salepageStudio.updateCurrentBlockProperty('heroMediaType', this.value)" class="${inputClass}">
                    <option value="auto" ${heroType === 'auto' ? 'selected' : ''}>อัตโนมัติ</option>
                    <option value="image" ${heroType === 'image' ? 'selected' : ''}>รูปภาพ</option>
                    <option value="gif" ${heroType === 'gif' ? 'selected' : ''}>GIF</option>
                    <option value="video" ${heroType === 'video' ? 'selected' : ''}>วิดีโอ</option>
                  </select>
                </div>
                <div>
                  <label class="block text-[#a89c9c] mb-1 text-[10px]">สัดส่วน</label>
                  <select onchange="window.salepageStudio.updateCurrentBlockProperty('heroAspectRatio', this.value)" class="${inputClass}">
                    <option value="auto" ${heroRatio === 'auto' ? 'selected' : ''}>ตามขนาดจริง</option>
                    <option value="16/9" ${heroRatio === '16/9' ? 'selected' : ''}>16:9</option>
                    <option value="4/3" ${heroRatio === '4/3' ? 'selected' : ''}>4:3</option>
                    <option value="1/1" ${heroRatio === '1/1' ? 'selected' : ''}>1:1</option>
                    <option value="4/5" ${heroRatio === '4/5' ? 'selected' : ''}>4:5</option>
                    <option value="9/16" ${heroRatio === '9/16' ? 'selected' : ''}>9:16</option>
                  </select>
                </div>
              </div>
              <select onchange="window.salepageStudio.updateCurrentBlockProperty('heroObjectFit', this.value)" class="${inputClass}">
                <option value="contain" ${heroFit === 'contain' ? 'selected' : ''}>แสดงครบไม่โดนตัด (Contain)</option>
                <option value="cover" ${heroFit === 'cover' ? 'selected' : ''}>เต็มกรอบพอดี (Cover)</option>
              </select>
            </div>
          </div>
        `;
      }

      case 'floatingBar': {
        const layout = block.layout || 'split';
        const leftText = block.leftButtonText || 'แชท LINE';
        const leftColor = block.leftButtonColor || '#00C853';
        const rightColor = block.rightButtonColor || this.activeTemplate.theme.primaryColor;
        const rightUrl = block.rightButtonUrl || '#liveOrderFormSection';
        const mediaType = block.mediaType || 'auto';
        const mediaRatio = block.mediaAspectRatio || 'auto';
        const mediaFit = block.mediaObjectFit || 'contain';
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">รูปแบบแถบปุ่มลอย</label>
              <select onchange="window.salepageStudio.updateCurrentBlockProperty('layout', this.value)" class="${inputClass}">
                <option value="split" ${layout === 'split' ? 'selected' : ''}>ปุ่มคู่ซ้าย-ขวา (เต็มแถว)</option>
                <option value="classic" ${layout === 'classic' ? 'selected' : ''}>แถบราคา + ปุ่มสั่งซื้อ</option>
              </select>
            </div>

            <div class="p-2.5 rounded-lg bg-[#140808] border border-white/[0.08] space-y-2">
              <div class="text-[11px] font-semibold text-emerald-400 flex items-center gap-1.5">
                <i class="fa-solid fa-arrow-left text-[10px]"></i> ปุ่มซ้าย (เช่น แชท LINE)
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1 text-[10px]">ข้อความปุ่มซ้าย</label>
                <input type="text" value="${this.escapeAttr(leftText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('leftButtonText', this.value)" class="${inputClass}" />
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1 text-[10px]">ลิงก์ปุ่มซ้าย (LINE / โทร / URL)</label>
                <input type="text" value="${this.escapeAttr(block.lineButtonUrl)}" onchange="window.salepageStudio.updateCurrentBlockProperty('lineButtonUrl', this.value)" class="${inputClass} font-mono" />
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] text-[#a89c9c]">สีปุ่มซ้าย</span>
                <input type="color" value="${this.escapeAttr(leftColor)}" onchange="window.salepageStudio.updateCurrentBlockProperty('leftButtonColor', this.value)" class="w-10 h-7 rounded cursor-pointer bg-transparent border border-white/15" />
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1 text-[10px]">อีเวนต์ Facebook Pixel ปุ่มซ้าย</label>
                ${this.renderEventSelector(
                  block.leftButtonEvent || 'Contact',
                  `window.salepageStudio.updateBlockEventSelect('leftButtonEvent', this.value)`,
                  `window.salepageStudio.updateCurrentBlockProperty('leftButtonEvent', this.value)`,
                  inputClass
                )}
              </div>
            </div>

            <div class="p-2.5 rounded-lg bg-[#140808] border border-white/[0.08] space-y-2">
              <div class="text-[11px] font-semibold text-[#ff6666] flex items-center gap-1.5">
                <i class="fa-solid fa-arrow-right text-[10px]"></i> ปุ่มขวา (เช่น สั่งซื้อทันที)
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1 text-[10px]">ข้อความปุ่มขวา</label>
                <input type="text" value="${this.escapeAttr(block.buttonText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('buttonText', this.value)" class="${inputClass}" />
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1 text-[10px]">ปลายทางปุ่มขวา (#pricingSection หรือ URL)</label>
                <input type="text" value="${this.escapeAttr(rightUrl)}" onchange="window.salepageStudio.updateCurrentBlockProperty('rightButtonUrl', this.value)" class="${inputClass} font-mono" />
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] text-[#a89c9c]">สีปุ่มขวา</span>
                <input type="color" value="${this.escapeAttr(rightColor)}" onchange="window.salepageStudio.updateCurrentBlockProperty('rightButtonColor', this.value)" class="w-10 h-7 rounded cursor-pointer bg-transparent border border-white/15" />
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1 text-[10px]">อีเวนต์ Facebook Pixel ปุ่มขวา</label>
                ${this.renderEventSelector(
                  block.rightButtonEvent || 'InitiateCheckout',
                  `window.salepageStudio.updateBlockEventSelect('rightButtonEvent', this.value)`,
                  `window.salepageStudio.updateCurrentBlockProperty('rightButtonEvent', this.value)`,
                  inputClass
                )}
              </div>
            </div>

            ${
              layout === 'classic'
                ? `
              <div>
                <label class="block text-[#a89c9c] mb-1">ข้อความราคา / โปรโมชั่น</label>
                <input type="text" value="${this.escapeAttr(block.priceText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('priceText', this.value)" class="${inputClass}" />
              </div>`
                : ''
            }

            <div class="p-2.5 rounded-lg bg-[#140808] border border-white/[0.08] space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-semibold text-white">แบนเนอร์สื่อ (ภาพ / GIF / วิดีโอ)</span>
                ${
                  block.mediaUrl
                    ? `<button type="button" onclick="window.salepageStudio.updateCurrentBlockProperty('mediaUrl', '')" class="text-[10px] text-[#ff6666] hover:underline">ลบสื่อ</button>`
                    : ''
                }
              </div>
              <label class="w-full py-2 px-3 rounded-lg bg-[#1a0b0b] hover:bg-[#2a1212] border border-dashed border-[#e51919]/50 text-[#fafafa] flex items-center justify-center gap-2 cursor-pointer transition-colors">
                <i class="fa-solid fa-cloud-arrow-up text-[#ff4d4d]"></i>
                <span>เลือกไฟล์ภาพ / GIF / วิดีโอ</span>
                <input type="file" accept="image/*,image/gif,video/mp4,video/webm,video/quicktime,video/*" onchange="window.salepageStudio.handleMediaFileUpload(event, '${block.id}', 'mediaUrl')" class="hidden" />
              </label>
              <input type="text" value="${this.escapeAttr(block.mediaUrl || '')}" placeholder="หรือวางลิงก์ภาพ / GIF / MP4 / YouTube" onchange="window.salepageStudio.updateCurrentBlockProperty('mediaUrl', this.value)" class="${inputClass} font-mono" />
              <div class="grid grid-cols-2 gap-2">
                <select onchange="window.salepageStudio.updateCurrentBlockProperty('mediaType', this.value)" class="${inputClass}">
                  <option value="auto" ${mediaType === 'auto' ? 'selected' : ''}>อัตโนมัติ</option>
                  <option value="image" ${mediaType === 'image' ? 'selected' : ''}>รูปภาพ</option>
                  <option value="gif" ${mediaType === 'gif' ? 'selected' : ''}>GIF</option>
                  <option value="video" ${mediaType === 'video' ? 'selected' : ''}>วิดีโอ</option>
                </select>
                <select onchange="window.salepageStudio.updateCurrentBlockProperty('mediaAspectRatio', this.value)" class="${inputClass}">
                  <option value="auto" ${mediaRatio === 'auto' ? 'selected' : ''}>ตามขนาดจริง</option>
                  <option value="16/9" ${mediaRatio === '16/9' ? 'selected' : ''}>16:9</option>
                  <option value="4/3" ${mediaRatio === '4/3' ? 'selected' : ''}>4:3</option>
                  <option value="1/1" ${mediaRatio === '1/1' ? 'selected' : ''}>1:1</option>
                </select>
              </div>
              <select onchange="window.salepageStudio.updateCurrentBlockProperty('mediaObjectFit', this.value)" class="${inputClass}">
                <option value="contain" ${mediaFit === 'contain' ? 'selected' : ''}>แสดงครบไม่โดนตัด (Contain)</option>
                <option value="cover" ${mediaFit === 'cover' ? 'selected' : ''}>เต็มกรอบ (Cover)</option>
              </select>
              <p class="text-[10px] text-[#8e8080]">เว้นว่างไว้หากต้องการแสดงเฉพาะปุ่มซ้าย-ขวา (รองรับมือถือ แท็บเล็ต และคอมพิวเตอร์)</p>
            </div>
          </div>
        `;
      }

      case 'video': {
        const currentType = block.mediaType || 'auto';
        const currentRatio = block.aspectRatio || 'auto';
        const currentFit = block.objectFit || 'contain';
        const detected = detectMediaKind(block.videoUrl, block.mediaType);
        const isVideoKind = detected === 'video' || currentType === 'video' || currentType === 'auto';
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">อัปโหลดไฟล์ (ภาพ / GIF / วิดีโอ)</label>
              <label class="w-full py-2 px-3 rounded-lg bg-[#1a0b0b] hover:bg-[#2a1212] border border-dashed border-[#e51919]/50 text-[#fafafa] flex items-center justify-center gap-2 cursor-pointer transition-colors">
                <i class="fa-solid fa-cloud-arrow-up text-[#ff4d4d]"></i>
                <span>เลือกไฟล์จากเครื่อง</span>
                <input type="file" accept="image/*,image/gif,video/mp4,video/webm,video/quicktime,video/*" onchange="window.salepageStudio.handleMediaFileUpload(event, '${block.id}')" class="hidden" />
              </label>
              <p class="text-[10px] text-[#8e8080] mt-1">รองรับ PNG, JPG, WebP, SVG, GIF, MP4, WebM, MOV ทุกขนาด</p>
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">หรือวางลิงก์ (ภาพ / GIF / MP4 / YouTube)</label>
              <input type="text" value="${this.escapeAttr(block.videoUrl)}" placeholder="https://... หรือลิงก์ YouTube" onchange="window.salepageStudio.updateCurrentBlockProperty('videoUrl', this.value)" class="${inputClass} font-mono" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[#a89c9c] mb-1">ประเภทสื่อ</label>
                <select onchange="window.salepageStudio.updateCurrentBlockProperty('mediaType', this.value)" class="${inputClass}">
                  <option value="auto" ${currentType === 'auto' ? 'selected' : ''}>อัตโนมัติ</option>
                  <option value="image" ${currentType === 'image' ? 'selected' : ''}>รูปภาพ</option>
                  <option value="gif" ${currentType === 'gif' ? 'selected' : ''}>GIF เคลื่อนไหว</option>
                  <option value="video" ${currentType === 'video' ? 'selected' : ''}>วิดีโอ</option>
                </select>
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1">ขนาด / สัดส่วน</label>
                <select onchange="window.salepageStudio.updateCurrentBlockProperty('aspectRatio', this.value)" class="${inputClass}">
                  <option value="auto" ${currentRatio === 'auto' ? 'selected' : ''}>ตามขนาดจริง</option>
                  <option value="16/9" ${currentRatio === '16/9' ? 'selected' : ''}>16:9 แนวนอน</option>
                  <option value="4/3" ${currentRatio === '4/3' ? 'selected' : ''}>4:3 มาตรฐาน</option>
                  <option value="1/1" ${currentRatio === '1/1' ? 'selected' : ''}>1:1 จัตุรัส</option>
                  <option value="4/5" ${currentRatio === '4/5' ? 'selected' : ''}>4:5 แนวตั้ง</option>
                  <option value="9/16" ${currentRatio === '9/16' ? 'selected' : ''}>9:16 Reels/TikTok</option>
                </select>
              </div>
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">การจัดวางในกรอบ</label>
              <select onchange="window.salepageStudio.updateCurrentBlockProperty('objectFit', this.value)" class="${inputClass}">
                <option value="contain" ${currentFit === 'contain' ? 'selected' : ''}>แสดงครบทุกส่วนไม่โดนตัด (Contain)</option>
                <option value="cover" ${currentFit === 'cover' ? 'selected' : ''}>เต็มกรอบพอดี (Cover)</option>
              </select>
            </div>
            ${
              isVideoKind
                ? `
              <div class="p-2.5 rounded-lg bg-[#140808] border border-white/[0.08] space-y-2">
                <div class="text-[11px] font-medium text-[#e5dede]">ตัวเลือกวิดีโอ</div>
                <div class="grid grid-cols-2 gap-2 text-[11px] text-[#c7bcbc]">
                  <label class="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" ${block.autoplay ? 'checked' : ''} onchange="window.salepageStudio.updateCurrentBlockProperty('autoplay', this.checked)" class="accent-[#e51919]" />
                    <span>เล่นอัตโนมัติ</span>
                  </label>
                  <label class="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" ${block.loop ? 'checked' : ''} onchange="window.salepageStudio.updateCurrentBlockProperty('loop', this.checked)" class="accent-[#e51919]" />
                    <span>วนลูป</span>
                  </label>
                  <label class="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" ${block.muted !== false ? 'checked' : ''} onchange="window.salepageStudio.updateCurrentBlockProperty('muted', this.checked)" class="accent-[#e51919]" />
                    <span>ปิดเสียง</span>
                  </label>
                  <label class="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" ${block.controls !== false ? 'checked' : ''} onchange="window.salepageStudio.updateCurrentBlockProperty('controls', this.checked)" class="accent-[#e51919]" />
                    <span>ปุ่มควบคุม</span>
                  </label>
                </div>
                <div>
                  <label class="block text-[#a89c9c] mb-1 text-[10px]">ภาพหน้าปกวิดีโอ (ถ้ามี)</label>
                  <input type="text" value="${this.escapeAttr(block.posterImage)}" placeholder="https://..." onchange="window.salepageStudio.updateCurrentBlockProperty('posterImage', this.value)" class="${inputClass} font-mono" />
                </div>
              </div>
            `
                : ''
            }
            <div>
              <label class="block text-[#a89c9c] mb-1">หัวข้อ (เว้นว่างได้)</label>
              <input type="text" value="${this.escapeAttr(block.headline)}" onchange="window.salepageStudio.updateCurrentBlockProperty('headline', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">คำบรรยายใต้ภาพ / วิดีโอ</label>
              <input type="text" value="${this.escapeAttr(block.caption)}" onchange="window.salepageStudio.updateCurrentBlockProperty('caption', this.value)" class="${inputClass}" />
            </div>
            <label class="flex items-center gap-2 text-[11px] text-[#c7bcbc] cursor-pointer">
              <input type="checkbox" ${block.rounded !== false ? 'checked' : ''} onchange="window.salepageStudio.updateCurrentBlockProperty('rounded', this.checked)" class="accent-[#e51919]" />
              <span>ขอบโค้งมน</span>
            </label>
          </div>
        `;
      }

      case 'countdown':
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">ข้อความกระตุ้นเวลา</label>
              <input type="text" value="${this.escapeAttr(block.urgencyText)}" onchange="window.salepageStudio.updateCurrentBlockProperty('urgencyText', this.value)" class="${inputClass}" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[#a89c9c] mb-1">ชั่วโมง</label>
                <input type="number" value="${block.hours}" onchange="window.salepageStudio.updateCurrentBlockProperty('hours', parseInt(this.value, 10) || 0)" class="${inputClass} font-mono" />
              </div>
              <div>
                <label class="block text-[#a89c9c] mb-1">นาที</label>
                <input type="number" value="${block.minutes}" onchange="window.salepageStudio.updateCurrentBlockProperty('minutes', parseInt(this.value, 10) || 0)" class="${inputClass} font-mono" />
              </div>
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">สินค้าคงเหลือ</label>
              <input type="number" value="${block.stockLeft}" onchange="window.salepageStudio.updateCurrentBlockProperty('stockLeft', parseInt(this.value, 10) || 0)" class="${inputClass} font-mono" />
            </div>
            <div class="pt-2 border-t border-white/[0.08] space-y-2">
              <label class="block text-[#e5dede] font-semibold">ปุ่มลิงก์โปรโมชั่น (ไม่บังคับ)</label>
              <input type="text" value="${this.escapeAttr(block.promoLinkText || '')}" placeholder="เช่น รับสิทธิ์โปรนี้เลย" onchange="window.salepageStudio.updateCurrentBlockProperty('promoLinkText', this.value)" class="${inputClass}" />
              <input type="text" value="${this.escapeAttr(block.promoUrl || '')}" placeholder="วาง URL หรือ #liveOrderFormSection" onchange="window.salepageStudio.updateCurrentBlockProperty('promoUrl', this.value)" class="${inputClass} font-mono" />
            </div>
          </div>
        `;

      case 'pricing':
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">หัวข้อตารางราคา</label>
              <input type="text" value="${this.escapeAttr(block.headline)}" onchange="window.salepageStudio.updateCurrentBlockProperty('headline', this.value)" class="${inputClass}" />
            </div>
            <div>
              <label class="block text-[#a89c9c] mb-1">คำอธิบาย</label>
              <input type="text" value="${this.escapeAttr(block.subheadline)}" onchange="window.salepageStudio.updateCurrentBlockProperty('subheadline', this.value)" class="${inputClass}" />
            </div>
          </div>
        `;

      default:
        return `
          <div class="space-y-3 text-xs">
            <div>
              <label class="block text-[#a89c9c] mb-1">หัวข้อ</label>
              <input type="text" value="${this.escapeAttr(block.title || '')}" onchange="window.salepageStudio.updateCurrentBlockProperty('title', this.value)" class="${inputClass}" />
            </div>
          </div>
        `;
    }
  }

  private getBlockTitle(block: SalepageBlock): string {
    switch (block.type) {
      case 'header':
        return 'แถบเมนูและเบอร์โทร';
      case 'quickLinks':
        return 'หน้ารวมลิ้ง';
      case 'hero':
        return 'แบนเนอร์และข้อความขาย';
      case 'countdown':
        return 'นับถอยหลังโปรโมชั่น';
      case 'features':
        return 'จุดเด่นสินค้า';
      case 'video':
        return 'ภาพ / GIF / วิดีโอ';
      case 'pricing':
        return 'แพ็กเกจและราคา';
      case 'reviews':
        return 'รีวิวจากลูกค้า';
      case 'orderForm':
        return 'ฟอร์มสั่งซื้อ COD';
      case 'faq':
        return 'คำถามที่พบบ่อย';
      case 'floatingBar':
        return 'ปุ่มลอยด้านล่าง';
      default:
        return block.type;
    }
  }

  // Public View & Interaction Handlers
  public openView(view: 'home' | 'editor' | 'auth') {
    if (view === 'editor' && !this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab: this.activeSidebarTab });
      return;
    }
    this.activeView = view;
    this.render();
  }

  public openAuthPage(
    mode: 'login' | 'register' = 'login',
    target?: { view: 'editor'; tab: 'templates' | 'blocks' | 'pixel' | 'orders'; blockId?: string }
  ) {
    this.authMode = mode;
    this.authError = null;
    this.authSuccess = null;
    if (target) {
      this.pendingAuthTarget = target;
    }
    this.quickDropdownOpen = false;
    this.activeView = 'auth';
    this.render();
  }

  public startSecureEditor(tab: 'templates' | 'blocks' | 'pixel' | 'orders' = 'templates') {
    if (!this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab });
      return;
    }
    this.activeView = 'editor';
    this.activeSidebarTab = tab;
    this.render();
  }

  public openEditorTab(tab: 'templates' | 'blocks' | 'pixel' | 'orders') {
    if (!this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab });
      return;
    }
    this.activeView = 'editor';
    this.activeSidebarTab = tab;
    this.render();
  }

  public setHeroStageMode(mode: 'interactive' | 'gif') {
    this.heroStageMode = mode;
    this.render();
  }

  public triggerHomePhoneAction(eventName: 'InitiateCheckout' | 'Contact' | 'ViewContent', label: string) {
    pixelTracker.track(eventName, { content_name: label, source_view: 'home_phone' }, 'button_click');
  }

  public triggerQuickLink(
    eventName: string,
    label: string,
    url: string
  ) {
    const normalized = normalizeUserUrl(url) || '#liveOrderFormSection';
    pixelTracker.track(
      eventName,
      { content_name: label, target_url: normalized },
      'button_click'
    );
    if (normalized.startsWith('#')) {
      const target = document.getElementById(normalized.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    this.scrollToLiveOrderForm(label, 890);
  }

  public applyTheme(themeId: string) {
    const preset = THEME_PRESETS.find((t) => t.id === themeId);
    if (!preset) return;
    this.activeThemeId = preset.id;
    this.activeTemplate.theme = { ...preset };
    // Sync header color seamlessly for dark/light themes
    const headerBlock = this.activeTemplate.blocks.find((b) => b.type === 'header');
    if (headerBlock && headerBlock.type === 'header') {
      headerBlock.bgColor = preset.isDark ? '#120606' : preset.primaryColor;
      headerBlock.textColor = '#fafafa';
    }
    this.render();
  }

  public applyThemeAndEdit(themeId: string) {
    this.applyTheme(themeId);
    if (!this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab: 'blocks' });
      return;
    }
    this.activeView = 'editor';
    this.activeSidebarTab = 'blocks';
    this.render();
  }

  public selectTemplateAndEdit(index: number) {
    this.switchTemplate(index);
    if (!this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab: 'blocks' });
      return;
    }
    this.activeView = 'editor';
    this.activeSidebarTab = 'blocks';
    this.render();
  }

  public switchTemplate(index: number) {
    if (index >= 0 && index < TEMPLATES.length) {
      this.currentTemplateIndex = index;
      this.activeTemplate = JSON.parse(JSON.stringify(TEMPLATES[index]));
      this.activeThemeId = this.activeTemplate.theme.id || THEME_PRESETS[index % THEME_PRESETS.length].id;
      this.selectedBlockId = null;
      this.render();
      pixelTracker.track('PageView', { template: this.activeTemplate.name });
    }
  }

  public selectBlock(blockId: string) {
    this.selectedBlockId = blockId;
    this.collapsedRightSections.delete('blockInspector');
    this.render();
  }

  public moveBlock(index: number, direction: number) {
    const newIdx = index + direction;
    // Keep the first block pinned at index 0
    if (index === 0 || newIdx <= 0 || newIdx >= this.activeTemplate.blocks.length) {
      return;
    }
    const temp = this.activeTemplate.blocks[index];
    this.activeTemplate.blocks[index] = this.activeTemplate.blocks[newIdx];
    this.activeTemplate.blocks[newIdx] = temp;
    this.render();
  }

  public toggleBlockVisibility(blockId: string) {
    const block = this.activeTemplate.blocks.find((b) => b.id === blockId);
    if (block) {
      block.visible = !block.visible;
      this.render();
    }
  }

  public deleteBlock(blockId: string) {
    const firstBlock = this.activeTemplate.blocks[0];
    if (firstBlock && firstBlock.id === blockId) {
      this.showNoticeToast('ไม่สามารถลบแถบแรกที่ถูกยึดไว้ได้', 'error');
      return;
    }
    this.activeTemplate.blocks = this.activeTemplate.blocks.filter((b) => b.id !== blockId);
    if (this.selectedBlockId === blockId) this.selectedBlockId = null;
    this.render();
  }

  public addBlock(type: SalepageBlock['type']) {
    const newId = `${type}-${Date.now()}`;
    let newBlock: SalepageBlock;

    switch (type) {
      case 'quickLinks':
        newBlock = {
          id: newId,
          type: 'quickLinks',
          visible: true,
          logoText: 'X',
          storeName: 'ชื่อร้านของคุณ',
          storeTagline: 'คำโปรยสั้น ๆ เกริ่นให้ลูกค้ารู้จักร้าน',
          footerCredit: 'สร้างด้วย XLINKX Studio',
          links: [
            {
              id: `ql-${Date.now()}-1`,
              label: 'สั่งซื้อเลย',
              icon: 'fa-bag-shopping',
              url: '#liveOrderFormSection',
              style: 'primary',
              eventName: 'InitiateCheckout',
            },
            {
              id: `ql-${Date.now()}-2`,
              label: 'แอดไลน์สอบถาม',
              icon: 'fa-comment-dots',
              url: 'https://line.me',
              style: 'glass',
              eventName: 'Contact',
            },
          ],
        };
        break;
      case 'video':
        newBlock = {
          id: newId,
          type: 'video',
          visible: true,
          headline: '',
          subheadline: '',
          videoUrl: REFERENCE_GIF_PATH,
          posterImage: '',
          caption: 'รองรับรูปภาพทุกขนาด, GIF เคลื่อนไหว และวิดีโอ MP4 / YouTube',
          mediaType: 'auto',
          aspectRatio: 'auto',
          objectFit: 'contain',
          autoplay: true,
          loop: true,
          muted: true,
          controls: true,
          rounded: true,
        };
        break;
      case 'countdown':
        newBlock = {
          id: newId,
          type: 'countdown',
          visible: true,
          urgencyText: 'โปรโมชั่นพิเศษประจำวัน จำกัดเวลา',
          hours: 2,
          minutes: 30,
          seconds: 0,
          claimedPercent: 80,
          stockLeft: 12,
          accentColor: this.activeTemplate.theme.primaryColor,
        };
        break;
      case 'features':
        newBlock = {
          id: newId,
          type: 'features',
          visible: true,
          headline: 'จุดเด่นของสินค้า',
          description: 'คุณภาพผ่านการรับรองมาตรฐาน',
          layout: 'grid',
          features: [
            { icon: 'fa-shield-halved', title: 'รับประกันของแท้', description: 'ตรวจสอบได้ทุกชิ้นก่อนชำระเงิน' },
            { icon: 'fa-truck-fast', title: 'จัดส่งด่วนทั่วไทย', description: 'ถึงหน้าบ้านภายใน 1-2 วันทำการ' },
          ],
        };
        break;
      case 'floatingBar':
        newBlock = {
          id: newId,
          type: 'floatingBar',
          visible: true,
          layout: 'split',
          leftButtonText: 'แชท LINE',
          leftButtonColor: '#00C853',
          buttonText: 'สั่งซื้อทันที',
          rightButtonColor: this.activeTemplate.theme.primaryColor,
          rightButtonUrl: '#liveOrderFormSection',
          priceText: 'เริ่มต้น 490.- · ส่งฟรี COD',
          lineButtonUrl: 'https://line.me',
          callNumber: '095-456-7890',
          showTimer: true,
        };
        break;
      default:
        newBlock = {
          id: newId,
          type: 'hero',
          visible: true,
          badge: 'สินค้าขายดีประจำเดือน',
          headline: 'โปรโมชั่นพิเศษ ลดสูงสุด 50%',
          subheadline: 'สั่งซื้อวันนี้ส่งฟรีเก็บเงินปลายทางทั่วประเทศ',
          heroImageUrl: REFERENCE_GIF_PATH,
          ctaText: 'สั่งซื้อเลย',
          ctaSubtext: 'มีบริการเก็บเงินปลายทาง ไม่บวกเพิ่ม',
          ratingText: '4.9/5 จากลูกค้าจริง',
          trustPoints: ['ส่งฟรีทั่วประเทศ', 'รับประกันของแท้'],
        };
    }

    // Insert regular content blocks before the sticky floating bar so the bar stays anchored at the bottom
    if (newBlock.type !== 'floatingBar') {
      const floatingIdx = this.activeTemplate.blocks.findIndex((b) => b.type === 'floatingBar');
      if (floatingIdx >= 0) {
        this.activeTemplate.blocks.splice(floatingIdx, 0, newBlock);
      } else {
        this.activeTemplate.blocks.push(newBlock);
      }
    } else {
      this.activeTemplate.blocks.push(newBlock);
    }
    this.selectedBlockId = newId;
    this.render();
  }

  public updateCurrentBlockProperty(key: string, value: any) {
    if (!this.selectedBlockId) return;
    const block = this.activeTemplate.blocks.find((b) => b.id === this.selectedBlockId);
    if (block) {
      (block as any)[key] = value;
      this.render();
    }
  }

  public updateQuickLink(
    index: number,
    key: 'label' | 'sublabel' | 'url' | 'eventName',
    value: string
  ) {
    if (!this.selectedBlockId) return;
    const block = this.activeTemplate.blocks.find((b) => b.id === this.selectedBlockId);
    if (block && block.type === 'quickLinks' && block.links[index]) {
      if (key === 'url') {
        block.links[index].url = value.trim();
      } else if (key === 'eventName') {
        block.links[index].eventName = value as QuickLinksBlock['links'][number]['eventName'];
      } else {
        block.links[index][key] = value;
      }
      this.render();
    }
  }

  public addQuickLinkItem() {
    if (!this.selectedBlockId) return;
    const block = this.activeTemplate.blocks.find((b) => b.id === this.selectedBlockId);
    if (block && block.type === 'quickLinks') {
      block.links.push({
        id: `ql-${Date.now()}`,
        label: 'ปุ่มลิงก์ใหม่',
        sublabel: 'วางลิงก์ปลายทางที่ต้องการ',
        icon: 'fa-link',
        url: 'https://line.me',
        style: 'glass',
        eventName: 'Contact',
      });
      this.render();
    }
  }

  public removeQuickLinkItem(index: number) {
    if (!this.selectedBlockId) return;
    const block = this.activeTemplate.blocks.find((b) => b.id === this.selectedBlockId);
    if (block && block.type === 'quickLinks' && block.links.length > 1) {
      block.links.splice(index, 1);
      this.render();
    }
  }

  public handleMediaFileUpload(
    event: Event,
    blockId: string,
    targetField: 'videoUrl' | 'heroImageUrl' | 'mediaUrl' = 'videoUrl'
  ) {
    const input = event.target as HTMLInputElement;
    const file = input?.files?.[0];
    if (!file) return;

    const block = this.activeTemplate.blocks.find((b) => b.id === blockId);
    if (!block) return;

    const isVideo = file.type.startsWith('video/');
    const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);
    const isImage = file.type.startsWith('image/');

    if (!isVideo && !isImage) {
      this.showNoticeToast('รองรับเฉพาะไฟล์รูปภาพ, GIF หรือวิดีโอเท่านั้น', 'error');
      return;
    }

    const applyMedia = (url: string, detectedKind: 'video' | 'gif' | 'image') => {
      if (targetField === 'heroImageUrl' && block.type === 'hero') {
        const heroBlock = block as HeroBlock;
        heroBlock.heroImageUrl = url;
        heroBlock.heroMediaType = detectedKind;
      } else if (targetField === 'mediaUrl' && block.type === 'floatingBar') {
        const floatBlock = block as FloatingBarBlock;
        floatBlock.mediaUrl = url;
        floatBlock.mediaType = detectedKind;
      } else if (block.type === 'video') {
        const vidBlock = block as VideoBlock;
        vidBlock.videoUrl = url;
        vidBlock.mediaType = detectedKind;
        if (detectedKind === 'video') {
          vidBlock.autoplay = true;
          vidBlock.loop = true;
          vidBlock.muted = true;
          vidBlock.controls = true;
        }
      }
      this.render();
    };

    if (isVideo) {
      const objectUrl = URL.createObjectURL(file);
      this.mediaObjectUrls.push(objectUrl);
      applyMedia(objectUrl, 'video');
      this.showNoticeToast('เพิ่มวิดีโอแล้ว (หากต้องการส่งออก HTML แนะนำวางลิงก์วิดีโอ/YouTube)');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        applyMedia(reader.result, isGif ? 'gif' : 'image');
        this.showNoticeToast(
          isGif ? 'อัปโหลด GIF เรียบร้อยแล้ว' : 'อัปโหลดรูปภาพเรียบร้อยแล้ว'
        );
      }
    };
    reader.onerror = () => {
      this.showNoticeToast('ไม่สามารถอ่านไฟล์ได้ กรุณาลองใหม่อีกครั้ง', 'error');
    };
    reader.readAsDataURL(file);
  }

  public selectPricingTier(tierId: string, name: string, price: number) {
    pixelTracker.track('AddToCart', { content_name: name, value: price, currency: 'THB' });
    this.scrollToLiveOrderForm(name, price);
  }

  public triggerHeroCta(
    eventName: string = 'InitiateCheckout',
    label: string = 'Hero CTA Click',
    url: string = '#liveOrderFormSection'
  ) {
    const targetUrl = normalizeUserUrl(url) || '#liveOrderFormSection';
    pixelTracker.track(
      eventName,
      {
        content_name: label,
        target_url: targetUrl,
        value: 890,
        currency: 'THB',
      },
      'button_click'
    );
    if (targetUrl.startsWith('#')) {
      const el = document.getElementById(targetUrl.slice(1));
      if (el) {
        el.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    this.scrollToLiveOrderForm(label, 890);
  }

  public scrollToLiveOrderForm(_name?: string, _price?: number) {
    const el = document.getElementById('liveOrderFormSection');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  public handleLiveOrderSubmit(form: HTMLFormElement) {
    const rawName = (form.elements.namedItem('customerName') as HTMLInputElement)?.value || '';
    const rawPhone = (form.elements.namedItem('customerPhone') as HTMLInputElement)?.value || '';
    const rawAddress = (form.elements.namedItem('customerAddress') as HTMLTextAreaElement)?.value || '';
    const selectedPkgRadio = form.querySelector('input[name="orderPkg"]:checked') as HTMLInputElement;
    const rawPkgName = selectedPkgRadio ? selectedPkgRadio.dataset.name || 'เซ็ตสินค้า' : 'เซ็ตสินค้า';
    const rawPkgPrice = selectedPkgRadio ? parseFloat(selectedPkgRadio.dataset.price || '890') : 890;

    // Sanitize & bound payload to match firebase-blueprint.json schema
    const name = rawName.trim().slice(0, 128);
    const phone = rawPhone.trim().slice(0, 32);
    const address = rawAddress.trim().slice(0, 500);
    const pkgName = rawPkgName.trim().slice(0, 128);
    const pkgPrice = Number.isFinite(rawPkgPrice) && rawPkgPrice >= 0 ? rawPkgPrice : 890;

    if (!name || !phone || !address) return;

    pixelTracker.track(
      'Purchase',
      { content_name: pkgName, value: pkgPrice, currency: 'THB', num_items: 1 },
      'form_submit'
    );
    pixelTracker.track(
      'Lead',
      { content_name: 'COD Order Submit', value: pkgPrice, currency: 'THB' },
      'form_submit'
    );

    const newOrder: CustomerOrder = {
      id: `ORD-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName: name,
      phone,
      address,
      packageName: pkgName,
      amount: pkgPrice,
      paymentMethod: 'COD',
      status: 'pending',
      timestamp: 'เมื่อสักครู่นี้',
    };
    this.orders.unshift(newOrder);

    // Persist order to Firestore
    const orderDocPath = `orders/${newOrder.id}`;
    setDoc(doc(db, 'orders', newOrder.id), {
      ...newOrder,
      createdAt: new Date().toISOString().slice(0, 64),
    }).catch((error) => {
      handleFirestoreError(error, OperationType.CREATE, orderDocPath);
    });

    this.showSuccessOrderModal(newOrder);
  }

  private showSuccessOrderModal(order: CustomerOrder) {
    const modal = document.getElementById('orderSuccessModal');
    if (!modal) return;

    modal.innerHTML = `
      <div class="bg-[#120707] text-white rounded-2xl max-w-sm w-full p-6 text-center shadow-2xl border border-white/10">
        <div class="w-14 h-14 bg-[#e51919]/20 text-[#ff4242] rounded-full flex items-center justify-center text-2xl mx-auto mb-4">
          <i class="fa-solid fa-circle-check"></i>
        </div>
        <h3 class="text-xl font-bold font-heading text-white mb-1">สั่งซื้อสำเร็จแล้ว</h3>
        <p class="text-[#b0a4a4] text-xs mb-4">
          เจ้าหน้าที่จะติดต่อกลับเพื่อยืนยันก่อนจัดส่ง ชำระเงินปลายทางหน้าบ้าน
        </p>
        <div class="bg-[#0a0404] p-4 rounded-xl text-left text-xs space-y-2 mb-5 border border-white/[0.08]">
          <div class="flex justify-between">
            <span class="text-[#a89c9c]">รหัสคำสั่งซื้อ</span>
            <span class="font-mono font-semibold text-[#ff5c5c]">${this.escapeAttr(order.id)}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-[#a89c9c]">แพ็กเกจ</span>
            <span class="font-medium text-white text-right">${this.escapeAttr(order.packageName)}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-[#a89c9c]">ยอดชำระปลายทาง</span>
            <span class="font-bold font-mono tabular-nums text-white text-sm">฿${order.amount.toLocaleString('th-TH')}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-[#a89c9c]">ผู้รับ</span>
            <span class="text-white">${this.escapeAttr(order.customerName)}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-[#a89c9c]">โทรศัพท์</span>
            <span class="font-mono text-white">${this.escapeAttr(order.phone)}</span>
          </div>
        </div>
        <button onclick="document.getElementById('orderSuccessModal').classList.add('hidden')" class="w-full py-2.5 crimson-cta-glow text-white font-semibold text-sm rounded-xl">
          ตกลง
        </button>
      </div>
    `;
    modal.classList.remove('hidden');
  }

  private showNoticeToast(message: string, tone: 'info' | 'error' = 'info') {
    const container = document.getElementById('pixelToastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `px-4 py-2.5 rounded-xl bg-[#140808] text-white border ${tone === 'error' ? 'border-[#e51919]/60' : 'border-white/15'} shadow-2xl text-xs pointer-events-auto max-w-sm`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  private showPixelEventToast(log: PixelEventLog) {
    const container = document.getElementById('pixelToastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className =
      'px-4 py-3 rounded-xl bg-[#140808]/95 text-white border border-[#e51919]/40 shadow-2xl backdrop-blur-md flex items-center gap-3 transition-all duration-200 pointer-events-auto max-w-xs';
    toast.innerHTML = `
      <div class="w-8 h-8 rounded-lg bg-[#e51919]/20 text-[#ff4242] flex items-center justify-center shrink-0">
        <i class="fa-solid fa-bullseye text-sm"></i>
      </div>
      <div class="flex-1 overflow-hidden">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-white truncate">${this.escapeAttr(log.eventName)}</span>
          <span class="text-[10px] text-[#8e8080] font-mono tabular-nums">${this.escapeAttr(log.timestamp)}</span>
        </div>
        <div class="text-[11px] text-[#b0a4a4] mt-0.5 truncate">
          ${log.platforms ? log.platforms.map((p) => p.toUpperCase()).join(' · ') : 'META'}${log.value ? ` · ฿${log.value.toLocaleString('th-TH')}` : ''}
        </div>
      </div>
    `;

    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  private updatePixelCountersUI() {
    const counts = pixelTracker.getCounts();
    for (const [key, val] of Object.entries(counts)) {
      const el = document.getElementById(`stat-${key}`);
      if (el) el.innerText = String(val);
    }
    const qPV = document.getElementById('quickCountPageView');
    const qPurch = document.getElementById('quickCountPurchase');
    if (qPV) qPV.innerText = `${counts.PageView}`;
    if (qPurch) qPurch.innerText = `${counts.Purchase}`;
  }

  private updatePixelLogsUI() {
    const logContainer = document.getElementById('pixelEventLogList');
    if (!logContainer) return;
    const logs = pixelTracker.getLogs();
    logContainer.innerHTML = logs.map((log) => this.renderLogItem(log)).join('');
  }

  public savePixelConfig() {
    const idInput = document.getElementById('pixelIdInput') as HTMLInputElement | null;
    const nameInput = document.getElementById('fbPixelNameInput') as HTMLInputElement | null;
    const testCodeInput = document.getElementById('pixelTestCodeInput') as HTMLInputElement | null;
    const capiInput = document.getElementById('fbCapiTokenInput') as HTMLInputElement | null;
    const currencySelect = document.getElementById('fbCurrencySelect') as HTMLSelectElement | null;
    const autoPv = document.getElementById('fbAutoPageView') as HTMLInputElement | null;
    const advMatch = document.getElementById('fbAdvancedMatching') as HTMLInputElement | null;
    const tiktokInput = document.getElementById('tiktokPixelInput') as HTMLInputElement | null;
    const googleInput = document.getElementById('googleTagInput') as HTMLInputElement | null;

    pixelTracker.updateConfig({
      pixelId: idInput?.value.trim() ?? pixelTracker.getConfig().pixelId,
      pixelName: nameInput?.value.trim() || 'Main Meta Pixel',
      testEventCode: testCodeInput?.value.trim() ?? pixelTracker.getConfig().testEventCode,
      capiAccessToken: capiInput?.value.trim() ?? pixelTracker.getConfig().capiAccessToken,
      currency: currencySelect?.value || pixelTracker.getConfig().currency || 'THB',
      autoPageView: autoPv ? autoPv.checked : pixelTracker.getConfig().autoPageView,
      advancedMatching: advMatch ? advMatch.checked : pixelTracker.getConfig().advancedMatching,
      tiktokPixelId: tiktokInput?.value.trim() ?? pixelTracker.getConfig().tiktokPixelId,
      googleTagId: googleInput?.value.trim() ?? pixelTracker.getConfig().googleTagId,
    });
    this.showNoticeToast('บันทึกการตั้งค่า Pixel ทั้ง 3 แพลตฟอร์มแล้ว');
    this.render();
  }

  public togglePixelEnabled(enabled: boolean) {
    pixelTracker.updateConfig({ isEnabled: enabled });
  }

  public togglePlatform(platform: 'tiktok' | 'google', enabled: boolean) {
    if (platform === 'tiktok') {
      pixelTracker.updateConfig({ tiktokEnabled: enabled });
    } else {
      pixelTracker.updateConfig({ googleEnabled: enabled });
    }
  }

  public exportOrdersCsv() {
    const header = 'Order ID,Customer Name,Phone,Address,Package,Amount,Status,Timestamp\n';
    const rows = this.orders
      .map(
        (o) =>
          `"${o.id}","${o.customerName}","${o.phone}","${o.address.replace(/"/g, '""')}","${o.packageName}",${o.amount},"${o.status}","${o.timestamp}"`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orders-xlinkx-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private openExportModal() {
    const modal = document.getElementById('exportModal');
    if (!modal) return;

    const config = pixelTracker.getConfig();
    const extraMetaPixelIds = (config.extraMetaPixels || [])
      .filter((p) => p.isEnabled && p.pixelId.trim())
      .map((p) => p.pixelId.trim());
    const htmlCode = generateExportHtml(
      this.activeTemplate,
      config.pixelId,
      config.testEventCode,
      config.tiktokEnabled ? config.tiktokPixelId : undefined,
      config.googleEnabled ? config.googleTagId : undefined,
      this.profileImageUrl || undefined,
      this.getAdDestinationUrl(),
      {
        autoPageView: config.autoPageView,
        advancedMatching: config.advancedMatching,
        currency: config.currency,
        extraMetaPixelIds,
      }
    );

    modal.innerHTML = `
      <div class="bg-[#110707] border border-white/10 text-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl flex flex-col max-h-[85vh]">
        <div class="flex items-center justify-between pb-3 border-b border-white/[0.08]">
          <div>
            <h3 class="text-lg font-bold font-heading text-white">ส่งออกโค้ด HTML</h3>
            <p class="text-xs text-[#a89c9c] mt-0.5">ฝังสคริปต์ Facebook Pixel เต็มรูปแบบพร้อมอัปโหลดใช้งานทันที</p>
          </div>
          <button onclick="document.getElementById('exportModal').classList.add('hidden')" class="p-1.5 text-[#a89c9c] hover:text-white">
            <i class="fa-solid fa-xmark text-lg"></i>
          </button>
        </div>

        <div class="flex-1 overflow-hidden my-4">
          <textarea id="exportedHtmlTextarea" readonly class="w-full h-80 bg-[#070303] font-mono text-xs text-[#ffcccc] p-4 rounded-xl border border-white/[0.08] focus:outline-none resize-none">${this.escapeAttr(htmlCode)}</textarea>
        </div>

        <div class="flex items-center justify-between pt-3 border-t border-white/[0.08] text-xs gap-3">
          <span class="text-[#8e8080] hidden sm:inline">ไฟล์ HTML เดี่ยวพร้อมสคริปต์ติดตามผล</span>
          <div class="flex items-center gap-2 ml-auto">
            <button onclick="window.salepageStudio.copyExportedCode()" class="px-4 py-2 bg-[#1c0c0c] hover:bg-[#2a1212] border border-white/10 text-white font-medium rounded-xl flex items-center gap-1.5 transition-colors">
              <i class="fa-regular fa-copy"></i>
              <span>คัดลอกโค้ด</span>
            </button>
            <button onclick="window.salepageStudio.downloadExportedHtml()" class="px-4 py-2 crimson-cta-glow text-white font-medium rounded-xl flex items-center gap-1.5">
              <i class="fa-solid fa-download"></i>
              <span>ดาวน์โหลด index.html</span>
            </button>
          </div>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');
  }

  public copyExportedCode() {
    const textarea = document.getElementById('exportedHtmlTextarea') as HTMLTextAreaElement;
    if (textarea) {
      textarea.select();
      navigator.clipboard.writeText(textarea.value);
      this.showNoticeToast('คัดลอกโค้ด HTML แล้ว');
    }
  }

  public downloadExportedHtml() {
    const config = pixelTracker.getConfig();
    const extraMetaPixelIds = (config.extraMetaPixels || [])
      .filter((p) => p.isEnabled && p.pixelId.trim())
      .map((p) => p.pixelId.trim());
    const htmlCode = generateExportHtml(
      this.activeTemplate,
      config.pixelId,
      config.testEventCode,
      config.tiktokEnabled ? config.tiktokPixelId : undefined,
      config.googleEnabled ? config.googleTagId : undefined,
      this.profileImageUrl || undefined,
      this.getAdDestinationUrl(),
      {
        autoPageView: config.autoPageView,
        advancedMatching: config.advancedMatching,
        currency: config.currency,
        extraMetaPixelIds,
      }
    );
    const blob = new Blob([htmlCode], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `salepage-${this.activeTemplate.category}.html`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private attachEventListeners() {
    document.getElementById('device-mobile')?.addEventListener('click', () => {
      this.currentDevice = 'mobile';
      this.render();
    });
    document.getElementById('device-tablet')?.addEventListener('click', () => {
      this.currentDevice = 'tablet';
      this.render();
    });
    document.getElementById('device-desktop')?.addEventListener('click', () => {
      this.currentDevice = 'desktop';
      this.render();
    });

    document.getElementById('btnTogglePreview')?.addEventListener('click', () => {
      this.isPreviewMode = !this.isPreviewMode;
      this.render();
    });

    document.getElementById('btnOpenExport')?.addEventListener('click', () => {
      this.openExportModal();
    });

    document.getElementById('tab-templates')?.addEventListener('click', () => {
      this.activeSidebarTab = 'templates';
      this.render();
    });
    document.getElementById('tab-blocks')?.addEventListener('click', () => {
      this.activeSidebarTab = 'blocks';
      this.render();
    });
    document.getElementById('tab-pixel')?.addEventListener('click', () => {
      this.activeSidebarTab = 'pixel';
      this.render();
    });
    document.getElementById('tab-orders')?.addEventListener('click', () => {
      this.activeSidebarTab = 'orders';
      this.render();
    });
    document.removeEventListener('click', this.boundOutsideClick);
    document.addEventListener('click', this.boundOutsideClick);
  }

  public toggleQuickDropdown() {
    this.quickDropdownOpen = !this.quickDropdownOpen;
    this.render();
  }

  public quickNavigate(target: 'home' | 'blocks' | 'templates' | 'pixel' | 'orders') {
    this.quickDropdownOpen = false;
    if (target === 'home') {
      this.activeView = 'home';
      this.render();
      return;
    }
    if (!this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab: target });
      return;
    }
    this.activeView = 'editor';
    this.activeSidebarTab = target;
    this.render();
  }

  public jumpToBlock(blockId: string) {
    this.quickDropdownOpen = false;
    if (!this.currentUser) {
      this.openAuthPage('login', { view: 'editor', tab: 'blocks', blockId });
      return;
    }
    this.activeView = 'editor';
    this.activeSidebarTab = 'blocks';
    this.selectedBlockId = blockId;
    this.collapsedRightSections.delete('blockInspector');
    this.render();
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-block-id="${blockId}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  public openXrShowroom() {
    this.quickDropdownOpen = false;
    this.render();
    if (typeof (window as any).launchXrShowroom === 'function') {
      (window as any).launchXrShowroom();
    }
  }

  public handleBlockDragStart(event: DragEvent, index: number) {
    if (index === 0) {
      event.preventDefault();
      return;
    }
    this.draggedBlockIndex = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(index));
    }
    (event.currentTarget as HTMLElement)?.classList.add('block-item-dragging');
  }

  public handleBlockDragOver(event: DragEvent, targetIndex: number) {
    if (targetIndex === 0 || this.draggedBlockIndex === 0) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    (event.currentTarget as HTMLElement)?.classList.add('block-item-dragover');
  }

  public handleBlockDragLeave(event: DragEvent) {
    (event.currentTarget as HTMLElement)?.classList.remove('block-item-dragover');
  }

  public handleBlockDrop(event: DragEvent, targetIndex: number) {
    event.preventDefault();
    (event.currentTarget as HTMLElement)?.classList.remove('block-item-dragover');
    const fromIndex = this.draggedBlockIndex;
    if (fromIndex === null || fromIndex === 0 || targetIndex === 0 || fromIndex === targetIndex) {
      this.draggedBlockIndex = null;
      return;
    }
    const blocks = this.activeTemplate.blocks;
    const [moved] = blocks.splice(fromIndex, 1);
    blocks.splice(targetIndex, 0, moved);
    this.draggedBlockIndex = null;
    this.render();
  }

  public handleBlockDragEnd() {
    this.draggedBlockIndex = null;
    document.querySelectorAll('.block-item-dragging, .block-item-dragover').forEach((el) => {
      el.classList.remove('block-item-dragging', 'block-item-dragover');
    });
  }

  private getEffectiveSlug(): string {
    const cleanSlug = this.pageSlug
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 50);
    return cleanSlug || this.activeTemplate.category || 'promo';
  }

  private getAdDestinationUrl(): string {
    return `https://${this.pageDomain}/${this.getEffectiveSlug()}`;
  }

  private renderEventSelector(
    currentEvent: string,
    onSelectChangeJs: string,
    onCustomChangeJs: string,
    inputClass: string
  ): string {
    const isCustom = !isStandardFacebookEvent(currentEvent || 'Lead');
    return `
      <div class="space-y-1.5">
        <select onchange="${onSelectChangeJs}" class="${inputClass}">
          ${FACEBOOK_STANDARD_EVENTS.map(
            (ev) => `<option value="${ev.value}" ${!isCustom && currentEvent === ev.value ? 'selected' : ''}>${ev.label} (${ev.desc})</option>`
          ).join('')}
          <option value="__custom__" ${isCustom ? 'selected' : ''}>กำหนดชื่ออีเวนต์เอง (Custom)...</option>
        </select>
        ${
          isCustom
            ? `<input type="text" value="${this.escapeAttr(currentEvent === '__custom__' ? '' : currentEvent)}" placeholder="พิมพ์ชื่อ Custom Event เช่น ClickPromo" onchange="${onCustomChangeJs}" class="${inputClass} font-mono border-[#1877F2]/50" />`
            : ''
        }
      </div>
    `;
  }

  public updateQuickLinkEventSelect(index: number, value: string) {
    if (value === '__custom__') {
      this.updateQuickLink(index, 'eventName', 'CustomClick');
      return;
    }
    this.updateQuickLink(index, 'eventName', value);
  }

  public updateBlockEventSelect(prop: 'ctaEvent' | 'leftButtonEvent' | 'rightButtonEvent', value: string) {
    if (value === '__custom__') {
      this.updateCurrentBlockProperty(prop, 'CustomEvent');
      return;
    }
    this.updateCurrentBlockProperty(prop, value);
  }

  public togglePixelCardCollapse(cardKey: string) {
    if (this.collapsedPixelCards.has(cardKey)) {
      this.collapsedPixelCards.delete(cardKey);
    } else {
      this.collapsedPixelCards.add(cardKey);
    }
    this.render();
  }

  public toggleRightSectionCollapse(sectionKey: string) {
    if (this.collapsedRightSections.has(sectionKey)) {
      this.collapsedRightSections.delete(sectionKey);
    } else {
      this.collapsedRightSections.add(sectionKey);
    }
    this.render();
  }

  public addExtraMetaPixel() {
    const config = pixelTracker.getConfig();
    const list = [...(config.extraMetaPixels || [])];
    const newId = `mp-${Date.now()}`;
    list.push({
      id: newId,
      pixelId: '',
      pixelName: `Meta Pixel #${list.length + 2}`,
      testEventCode: '',
      capiAccessToken: '',
      isEnabled: true,
    });
    pixelTracker.updateConfig({ extraMetaPixels: list });
    this.showNoticeToast('เพิ่มช่อง Meta Pixel ใหม่แล้ว');
    this.render();
  }

  public updateExtraMetaPixel(
    id: string,
    key: 'pixelId' | 'pixelName' | 'testEventCode' | 'capiAccessToken' | 'isEnabled',
    value: string | boolean
  ) {
    const config = pixelTracker.getConfig();
    const list = [...(config.extraMetaPixels || [])];
    const target = list.find((p) => p.id === id);
    if (!target) return;
    if (key === 'isEnabled') {
      target.isEnabled = Boolean(value);
    } else {
      target[key] = String(value).trim();
    }
    pixelTracker.updateConfig({ extraMetaPixels: list });
    if (key === 'isEnabled' || key === 'pixelName') {
      this.render();
    }
  }

  public removeExtraMetaPixel(id: string) {
    const config = pixelTracker.getConfig();
    const list = (config.extraMetaPixels || []).filter((p) => p.id !== id);
    this.collapsedPixelCards.delete(`extra-${id}`);
    pixelTracker.updateConfig({ extraMetaPixels: list });
    this.showNoticeToast('ลบ Pixel เรียบร้อยแล้ว');
    this.render();
  }

  public updatePageSlug(value: string) {
    this.pageSlug = value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 50);
    this.render();
  }

  public updatePageDomain(domain: string) {
    this.pageDomain = domain.trim() || 'xlinkx.click';
    this.render();
  }

  public handleProfileImageUpload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input?.files?.[0];
    if (!file) return;

    const allowedTypes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/avif',
      'image/bmp',
    ];
    if (!allowedTypes.includes(file.type)) {
      this.showNoticeToast('รองรับเฉพาะ JPG, PNG, WEBP, GIF, AVIF, BMP เท่านั้น', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.showNoticeToast('ไฟล์รูปโปรไฟล์ต้องมีขนาดไม่เกิน 5MB', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.profileImageUrl = reader.result;
        this.render();
        this.showNoticeToast('อัปโหลดรูปโปรไฟล์เรียบร้อยแล้ว');
      }
    };
    reader.onerror = () => {
      this.showNoticeToast('ไม่สามารถอ่านไฟล์รูปโปรไฟล์ได้', 'error');
    };
    reader.readAsDataURL(file);
  }

  public removeProfileImage() {
    this.profileImageUrl = '';
    this.render();
    this.showNoticeToast('ลบรูปโปรไฟล์แล้ว');
  }

  public copyAdDestinationUrl() {
    const url = this.getAdDestinationUrl();
    const onCopied = () => {
      this.copiedAdLink = true;
      if (this.copyLinkTimer) window.clearTimeout(this.copyLinkTimer);
      this.render();
      this.showNoticeToast(`คัดลอกลิงก์ปลายทางสำหรับยิงแอดแล้ว: ${url}`);
      this.copyLinkTimer = window.setTimeout(() => {
        this.copiedAdLink = false;
        const btn = document.getElementById('btnCopyAdUrl');
        if (btn) {
          btn.className =
            'w-full py-2.5 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-2 transition-all bg-[#e51919] hover:bg-[#ff2a2a] text-white border-[#e51919]/80 shadow-[0_0_16px_rgba(229,25,25,0.28)]';
          btn.innerHTML = '<i class="fa-solid fa-copy"></i><span>คัดลอกลิงก์ไปยิงแอดปลายทาง</span>';
        }
      }, 2200);
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).then(onCopied).catch(() => {
        this.showNoticeToast(`ลิงก์ปลายทาง: ${url}`);
      });
    } else {
      this.showNoticeToast(`ลิงก์ปลายทาง: ${url}`);
    }
  }

  private loadSavedSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.activeTemplate && Array.isArray(parsed.activeTemplate.blocks)) {
        this.activeTemplate = parsed.activeTemplate;
        if (typeof parsed.currentTemplateIndex === 'number' && parsed.currentTemplateIndex >= 0 && parsed.currentTemplateIndex < TEMPLATES.length) {
          this.currentTemplateIndex = parsed.currentTemplateIndex;
        }
        if (typeof parsed.activeThemeId === 'string' && parsed.activeThemeId) {
          this.activeThemeId = parsed.activeThemeId;
        }
        if (parsed.currentDevice === 'mobile' || parsed.currentDevice === 'tablet' || parsed.currentDevice === 'desktop') {
          this.currentDevice = parsed.currentDevice;
        }
        if (typeof parsed.savedAt === 'string') {
          this.lastSavedAt = parsed.savedAt;
        }
      }
      if (parsed && typeof parsed.pageDomain === 'string' && parsed.pageDomain) {
        this.pageDomain = parsed.pageDomain;
      }
      if (parsed && typeof parsed.pageSlug === 'string') {
        this.pageSlug = parsed.pageSlug;
      }
      if (parsed && typeof parsed.profileImageUrl === 'string') {
        this.profileImageUrl = parsed.profileImageUrl;
      }
      if (parsed && parsed.pixelConfig && typeof parsed.pixelConfig === 'object') {
        pixelTracker.applyLocalConfig(parsed.pixelConfig);
      }
    } catch {
      // Ignore corrupt local settings and keep template defaults
    }
  }

  public saveAllSettings() {
    // Capture live Pixel form values from the unified 3-platform Pixel tab if rendered
    const idInput = document.getElementById('pixelIdInput') as HTMLInputElement | null;
    const testCodeInput = document.getElementById('pixelTestCodeInput') as HTMLInputElement | null;
    const tiktokInput = document.getElementById('tiktokPixelInput') as HTMLInputElement | null;
    const googleInput = document.getElementById('googleTagInput') as HTMLInputElement | null;
    const fbNameInput = document.getElementById('fbPixelNameInput') as HTMLInputElement | null;
    const fbCapiInput = document.getElementById('fbCapiTokenInput') as HTMLInputElement | null;
    const fbCurrencySelect = document.getElementById('fbCurrencySelect') as HTMLSelectElement | null;
    const fbAutoPv = document.getElementById('fbAutoPageView') as HTMLInputElement | null;
    const fbAdvMatch = document.getElementById('fbAdvancedMatching') as HTMLInputElement | null;
    const slugInput = document.getElementById('pageSlugInput') as HTMLInputElement | null;
    if (slugInput) {
      this.pageSlug = slugInput.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 50);
    }

    if (idInput || testCodeInput || tiktokInput || googleInput || fbNameInput) {
      pixelTracker.updateConfig({
        ...(idInput ? { pixelId: idInput.value.trim() } : {}),
        ...(testCodeInput ? { testEventCode: testCodeInput.value.trim() } : {}),
        ...(tiktokInput ? { tiktokPixelId: tiktokInput.value.trim() } : {}),
        ...(googleInput ? { googleTagId: googleInput.value.trim() } : {}),
        ...(fbNameInput ? { pixelName: fbNameInput.value.trim() || 'Main Meta Pixel' } : {}),
        ...(fbCapiInput ? { capiAccessToken: fbCapiInput.value.trim() } : {}),
        ...(fbCurrencySelect ? { currency: fbCurrencySelect.value || 'THB' } : {}),
        ...(fbAutoPv ? { autoPageView: fbAutoPv.checked } : {}),
        ...(fbAdvMatch ? { advancedMatching: fbAdvMatch.checked } : {}),
      });
    } else if (isVerifiedAdmin(this.currentUser)) {
      pixelTracker.updateConfig(pixelTracker.getConfig());
    }

    // Clone template and strip ephemeral blob: URLs so reloaded sessions never show broken local video refs
    const templateToSave: SalepageTemplate = JSON.parse(JSON.stringify(this.activeTemplate));
    let skippedBlobMedia = false;
    for (const block of templateToSave.blocks) {
      if (block.type === 'video' && typeof block.videoUrl === 'string' && block.videoUrl.startsWith('blob:')) {
        block.videoUrl = '';
        skippedBlobMedia = true;
      }
      if (block.type === 'hero' && typeof block.heroImageUrl === 'string' && block.heroImageUrl.startsWith('blob:')) {
        block.heroImageUrl = REFERENCE_GIF_PATH;
        skippedBlobMedia = true;
      }
      if (block.type === 'floatingBar' && typeof block.mediaUrl === 'string' && block.mediaUrl.startsWith('blob:')) {
        block.mediaUrl = '';
        skippedBlobMedia = true;
      }
    }

    const savedAt = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    try {
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({
          currentTemplateIndex: this.currentTemplateIndex,
          activeThemeId: this.activeThemeId,
          currentDevice: this.currentDevice,
          pageDomain: this.pageDomain,
          pageSlug: this.pageSlug,
          profileImageUrl: this.profileImageUrl,
          activeTemplate: templateToSave,
          pixelConfig: pixelTracker.getConfig(),
          savedAt,
        })
      );
      this.lastSavedAt = savedAt;
      this.justSaved = true;
      if (this.saveFeedbackTimer) window.clearTimeout(this.saveFeedbackTimer);
      this.render();

      const adminSynced = isVerifiedAdmin(this.currentUser) ? ' · ซิงค์ Pixel ไป Firestore แล้ว' : '';
      const blobHint = skippedBlobMedia ? ' (วิดีโอจากเครื่องไม่ถูกจำหลังรีเฟรช แนะนำใช้ลิงก์ URL/YouTube)' : '';
      this.showNoticeToast(`บันทึกการตั้งค่าเรียบร้อยแล้ว (${savedAt})${adminSynced}${blobHint}`);

      this.saveFeedbackTimer = window.setTimeout(() => {
        this.justSaved = false;
        const btn = document.getElementById('btnSaveSettings');
        if (btn) {
          btn.className =
            'px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-all bg-[#e51919] hover:bg-[#ff2a2a] text-white border-[#e51919]/80 shadow-[0_0_14px_rgba(229,25,25,0.3)] hover:shadow-[0_0_20px_rgba(229,25,25,0.5)]';
          btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i><span>บันทึกการตั้งค่า</span>';
          btn.title = this.lastSavedAt
            ? `บันทึกล่าสุด ${this.lastSavedAt}`
            : 'บันทึกการตั้งค่าเทมเพลต บล็อก ปุ่มลอย และ Pixel ทั้งหมด';
        }
      }, 2400);
    } catch {
      this.showNoticeToast('ไม่สามารถบันทึกไฟล์ขนาดใหญ่ลงเบราว์เซอร์ได้ ลองลดขนาดไฟล์ GIF/รูปภาพหรือวางลิงก์แทน', 'error');
    }
  }

  public dispose() {
    if (this.countdownInterval) clearInterval(this.countdownInterval);
    if (this.saveFeedbackTimer) clearTimeout(this.saveFeedbackTimer);
    if (this.copyLinkTimer) clearTimeout(this.copyLinkTimer);
    if (this.unsubscribePixel) this.unsubscribePixel();
    this.stopOrdersListener();
    if (this.unsubscribeAuth) this.unsubscribeAuth();
    this.mediaObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    this.mediaObjectUrls = [];
    document.removeEventListener('click', this.boundOutsideClick);
  }
}
