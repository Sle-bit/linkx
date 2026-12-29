import { PixelConfig, PixelPlatform, TrackedEventsCount, PixelEventLog } from './types';
import { auth, db, isVerifiedAdmin, handleFirestoreError, OperationType } from './firebase';
import { doc, setDoc, getDoc } from 'firebase/firestore';

declare global {
  interface Window {
    fbq?: (...args: any[]) => void;
    _fbq?: any;
    ttq?: any;
    gtag?: (...args: any[]) => void;
  }
}

const STATS_STORAGE_KEY = 'xlinkx_pixel_stats_v1';

export interface FacebookEventOption {
  value: string;
  label: string;
  desc: string;
}

export const FACEBOOK_STANDARD_EVENTS: FacebookEventOption[] = [
  { value: 'PageView', label: 'PageView', desc: 'เข้าชมหน้าเว็บ' },
  { value: 'ViewContent', label: 'ViewContent', desc: 'ดูสินค้า / เนื้อหา' },
  { value: 'Lead', label: 'Lead', desc: 'ลูกค้าสนใจ / กรอกข้อมูล' },
  { value: 'Contact', label: 'Contact', desc: 'ทักแชท LINE / โทร' },
  { value: 'AddToCart', label: 'AddToCart', desc: 'หยิบใส่ตะกร้า' },
  { value: 'InitiateCheckout', label: 'InitiateCheckout', desc: 'เริ่มสั่งซื้อ' },
  { value: 'Purchase', label: 'Purchase', desc: 'สั่งซื้อสำเร็จ' },
  { value: 'CompleteRegistration', label: 'CompleteRegistration', desc: 'ลงทะเบียนเสร็จสิ้น' },
  { value: 'Subscribe', label: 'Subscribe', desc: 'สมัครสมาชิก / ติดตาม' },
  { value: 'Search', label: 'Search', desc: 'ค้นหาสินค้า' },
  { value: 'AddToWishlist', label: 'AddToWishlist', desc: 'เพิ่มรายการโปรด' },
  { value: 'AddPaymentInfo', label: 'AddPaymentInfo', desc: 'กรอกวิธีชำระเงิน' },
  { value: 'FindLocation', label: 'FindLocation', desc: 'ค้นหาสาขา / ร้านค้า' },
  { value: 'Schedule', label: 'Schedule', desc: 'นัดหมายเวลา' },
  { value: 'StartTrial', label: 'StartTrial', desc: 'เริ่มทดลองใช้งาน' },
  { value: 'SubmitApplication', label: 'SubmitApplication', desc: 'ส่งใบสมัคร' },
];

const STANDARD_EVENT_SET = new Set(FACEBOOK_STANDARD_EVENTS.map((e) => e.value));

export function isStandardFacebookEvent(eventName: string): boolean {
  return STANDARD_EVENT_SET.has(eventName);
}

export class PixelTracker {
  private config: PixelConfig;
  private counts: TrackedEventsCount;
  private logs: PixelEventLog[];
  private listeners: Array<() => void> = [];
  private toastListener?: (log: PixelEventLog) => void;
  private initializedPixelIds: Set<string> = new Set();
  private recentEventTimestamps: Map<string, number> = new Map();

  constructor(initialConfig?: Partial<PixelConfig>) {
    this.config = {
      pixelId: initialConfig?.pixelId || '984210573912048',
      pixelName: initialConfig?.pixelName || 'Main Meta Pixel',
      isEnabled: initialConfig?.isEnabled ?? true,
      testEventCode: initialConfig?.testEventCode || 'TEST84920',
      capiAccessToken: initialConfig?.capiAccessToken || '',
      defaultEventName: initialConfig?.defaultEventName || 'Lead',
      customEventName: initialConfig?.customEventName || '',
      autoPageView: initialConfig?.autoPageView ?? true,
      advancedMatching: initialConfig?.advancedMatching ?? false,
      currency: initialConfig?.currency || 'THB',
      extraMetaPixels: initialConfig?.extraMetaPixels || [],
      tiktokPixelId: initialConfig?.tiktokPixelId || 'CS109238471092',
      tiktokEnabled: initialConfig?.tiktokEnabled ?? true,
      googleTagId: initialConfig?.googleTagId || 'G-XLINKX2026',
      googleEnabled: initialConfig?.googleEnabled ?? true,
    };

    this.counts = {
      PageView: 142,
      ViewContent: 86,
      AddToCart: 34,
      InitiateCheckout: 21,
      Lead: 15,
      Purchase: 9,
      Contact: 28,
    };

    this.logs = [
      {
        id: 'evt-init-1',
        eventName: 'PageView',
        timestamp: new Date(Date.now() - 1000 * 60 * 12).toLocaleTimeString('th-TH'),
        platforms: ['meta', 'tiktok', 'google'],
        payload: { page_title: 'XLINKX Store Preview' },
        source: 'browser',
      },
      {
        id: 'evt-init-2',
        eventName: 'ViewContent',
        timestamp: new Date(Date.now() - 1000 * 60 * 8).toLocaleTimeString('th-TH'),
        value: 890,
        currency: 'THB',
        platforms: ['meta', 'tiktok', 'google'],
        payload: { content_name: 'ชุดขายดี 2 แถม 1', value: 890, currency: 'THB' },
        source: 'button_click',
      },
      {
        id: 'evt-init-3',
        eventName: 'InitiateCheckout',
        timestamp: new Date(Date.now() - 1000 * 60 * 3).toLocaleTimeString('th-TH'),
        value: 890,
        currency: 'THB',
        platforms: ['meta', 'tiktok', 'google'],
        payload: { content_name: 'สั่งซื้อเลย', value: 890, currency: 'THB' },
        source: 'button_click',
      },
    ];

    this.loadLocalStats();
    this.initializeMetaPixelInDom();
  }

  private loadLocalStats() {
    try {
      const raw = localStorage.getItem(STATS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.counts && typeof parsed.counts === 'object') {
        this.counts = { ...this.counts, ...parsed.counts };
      }
      if (parsed && Array.isArray(parsed.logs)) {
        this.logs = parsed.logs.slice(0, 40);
      }
    } catch {
      // Ignore corrupt local stats
    }
  }

  private saveLocalStats() {
    try {
      localStorage.setItem(
        STATS_STORAGE_KEY,
        JSON.stringify({
          counts: this.counts,
          logs: this.logs.slice(0, 40),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  public setToastListener(callback: (log: PixelEventLog) => void) {
    this.toastListener = callback;
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  public getConfig(): PixelConfig {
    return { ...this.config };
  }

  public getActivePlatforms(): PixelPlatform[] {
    const active: PixelPlatform[] = [];
    const hasExtraMeta = (this.config.extraMetaPixels || []).some((p) => p.isEnabled && p.pixelId.trim());
    if ((this.config.isEnabled && this.config.pixelId) || hasExtraMeta) active.push('meta');
    if (this.config.tiktokEnabled && this.config.tiktokPixelId) active.push('tiktok');
    if (this.config.googleEnabled && this.config.googleTagId) active.push('google');
    return active;
  }

  public async loadConfigFromFirestore(): Promise<void> {
    const user = auth.currentUser;
    if (!isVerifiedAdmin(user) || !user) return;
    const configPath = 'pixel_configs/active';
    try {
      await user.getIdToken();
      const snap = await getDoc(doc(db, 'pixel_configs', 'active'));
      if (snap.exists()) {
        const data = snap.data() as Partial<PixelConfig>;
        this.config = {
          ...this.config,
          pixelId: (data.pixelId ?? this.config.pixelId).slice(0, 64),
          pixelName: (data.pixelName ?? this.config.pixelName).slice(0, 100),
          isEnabled: typeof data.isEnabled === 'boolean' ? data.isEnabled : this.config.isEnabled,
          testEventCode: (data.testEventCode ?? this.config.testEventCode ?? '').slice(0, 64),
          capiAccessToken: (data.capiAccessToken ?? this.config.capiAccessToken ?? '').slice(0, 256),
        };
        this.initializeMetaPixelInDom();
        this.notify();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, configPath);
    }
  }

  public applyLocalConfig(newConfig: Partial<PixelConfig>) {
    this.config = { ...this.config, ...newConfig };
    this.initializeMetaPixelInDom();
    this.notify();
  }

  public updateConfig(newConfig: Partial<PixelConfig>) {
    this.config = { ...this.config, ...newConfig };
    this.initializeMetaPixelInDom();
    this.notify();

    // Only persist Meta Pixel/CAPI schema keys supported by Firestore rules when signed in as verified admin
    if (!isVerifiedAdmin(auth.currentUser)) return;

    const configPath = 'pixel_configs/active';
    setDoc(doc(db, 'pixel_configs', 'active'), {
      pixelId: String(this.config.pixelId || '').slice(0, 64),
      pixelName: String(this.config.pixelName || 'Main Meta Pixel').slice(0, 100),
      isEnabled: Boolean(this.config.isEnabled),
      testEventCode: String(this.config.testEventCode || '').slice(0, 64),
      capiAccessToken: String(this.config.capiAccessToken || '').slice(0, 256),
      updatedAt: new Date().toISOString().slice(0, 64),
    }).catch((err) => {
      handleFirestoreError(err, OperationType.WRITE, configPath);
    });
  }

  public getCounts(): TrackedEventsCount {
    return { ...this.counts };
  }

  public getLogs(): PixelEventLog[] {
    return [...this.logs];
  }

  public resetCounters() {
    this.counts = {
      PageView: 0,
      ViewContent: 0,
      AddToCart: 0,
      InitiateCheckout: 0,
      Lead: 0,
      Purchase: 0,
      Contact: 0,
    };
    this.logs = [];
    this.recentEventTimestamps.clear();
    this.saveLocalStats();
    this.notify();
  }

  public track(
    eventName: string,
    params: Record<string, any> = {},
    source: 'browser' | 'button_click' | 'form_submit' | 'simulation' = 'button_click'
  ) {
    const activePlatforms = this.getActivePlatforms();
    if (activePlatforms.length === 0) return;

    const safeEventName = (eventName || 'Lead').trim().slice(0, 64) || 'Lead';
    const isCustom = !isStandardFacebookEvent(safeEventName);
    const currency = String(params.currency || this.config.currency || 'THB').slice(0, 8);

    // Deduplicate accidental rapid double-clicks (650ms window) for non-simulation events
    if (source !== 'simulation') {
      const signature = `${safeEventName}|${params.content_name || ''}|${params.target_url || ''}|${params.value ?? ''}`;
      const now = Date.now();
      const lastFired = this.recentEventTimestamps.get(signature) || 0;
      if (now - lastFired < 650) {
        return;
      }
      this.recentEventTimestamps.set(signature, now);
    }

    // Increment count
    this.counts[safeEventName] = (this.counts[safeEventName] || 0) + 1;

    const numericValue =
      typeof params.value === 'number' && Number.isFinite(params.value) && params.value >= 0
        ? params.value
        : undefined;

    const eventId = `evt-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

    const logEntry: PixelEventLog = {
      id: eventId,
      eventName: safeEventName,
      timestamp: new Date().toLocaleTimeString('th-TH').slice(0, 64),
      value: numericValue,
      currency,
      platforms: activePlatforms,
      payload: {
        ...params,
        currency,
        event_id: eventId,
        is_custom: isCustom,
        platforms: activePlatforms,
        ...(this.config.testEventCode ? { test_event_code: this.config.testEventCode } : {}),
      },
      source,
    };

    // Keep last 40 logs & persist locally for accurate cross-reload counts
    this.logs.unshift(logEntry);
    if (this.logs.length > 40) {
      this.logs.pop();
    }
    this.saveLocalStats();

    // Dispatch to Meta Pixel with eventID deduplication (supports both standard & custom events)
    if (activePlatforms.includes('meta')) {
      try {
        if (typeof window.fbq === 'function') {
          window.fbq(isCustom ? 'trackCustom' : 'track', safeEventName, { ...params, currency }, { eventID: eventId });
        }
      } catch (e) {
        console.warn('fbq dispatch error:', e);
      }
    }

    // Dispatch to TikTok Pixel with event_id deduplication
    if (activePlatforms.includes('tiktok')) {
      try {
        if (window.ttq && typeof window.ttq.track === 'function') {
          window.ttq.track(eventName, params, { event_id: eventId });
        }
      } catch (e) {
        console.warn('ttq dispatch error:', e);
      }
    }

    // Dispatch to Google Tag (GA4) with event_id deduplication
    if (activePlatforms.includes('google')) {
      try {
        if (typeof window.gtag === 'function') {
          window.gtag('event', eventName, { ...params, event_id: eventId });
        }
      } catch (e) {
        console.warn('gtag dispatch error:', e);
      }
    }

    // Dispatch toast
    if (this.toastListener) {
      this.toastListener(logEntry);
    }

    this.notify();

    // Persist event to Firestore (strictly adhering to existing blueprint schema)
    const eventPath = `pixel_events/${logEntry.id}`;
    const eventDoc: Record<string, string | number> = {
      id: logEntry.id.slice(0, 64),
      eventName: logEntry.eventName.slice(0, 64),
      timestamp: logEntry.timestamp.slice(0, 64),
      currency: (logEntry.currency || 'THB').slice(0, 8),
      payloadJson: JSON.stringify(logEntry.payload).slice(0, 2048),
      source: logEntry.source,
    };
    if (typeof logEntry.value === 'number' && Number.isFinite(logEntry.value) && logEntry.value >= 0) {
      eventDoc.value = logEntry.value;
    }

    setDoc(doc(db, 'pixel_events', logEntry.id), eventDoc).catch((error) => {
      console.warn('Firestore event save error (continuing local tracking):', eventPath, error);
    });
  }

  private initializeMetaPixelInDom() {
    const targetIds: string[] = [];
    if (this.config.isEnabled && this.config.pixelId.trim()) {
      targetIds.push(this.config.pixelId.trim());
    }
    for (const extra of this.config.extraMetaPixels || []) {
      if (extra.isEnabled && extra.pixelId.trim() && !targetIds.includes(extra.pixelId.trim())) {
        targetIds.push(extra.pixelId.trim());
      }
    }
    if (targetIds.length === 0) return;

    if (!window.fbq) {
      const n: any = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!window._fbq) window._fbq = n;
      n.push = n;
      n.loaded = true;
      n.version = '2.0';
      n.queue = [];
      window.fbq = n;
    }

    let initializedAnyNew = false;
    for (const pid of targetIds) {
      if (this.initializedPixelIds.has(pid)) continue;
      try {
        if (typeof window.fbq === 'function') {
          window.fbq('init', pid);
          this.initializedPixelIds.add(pid);
          initializedAnyNew = true;
        }
      } catch (e) {
        console.warn('FB Pixel init failed:', pid, e);
      }
    }

    if (initializedAnyNew && this.config.autoPageView !== false) {
      try {
        if (typeof window.fbq === 'function') {
          window.fbq('track', 'PageView', {}, { eventID: `pv-${Date.now()}` });
        }
      } catch (e) {
        console.warn('FB Pixel PageView failed:', e);
      }
    }
  }

  public static generateScriptCode(
    pixelId: string,
    testEventCode?: string,
    tiktokPixelId?: string,
    googleTagId?: string,
    options?: { autoPageView?: boolean; advancedMatching?: boolean; extraMetaPixelIds?: string[] }
  ): string {
    const autoPV = options?.autoPageView !== false;
    const allMetaIds = Array.from(
      new Set([pixelId, ...(options?.extraMetaPixelIds || [])].map((id) => (id || '').trim()).filter(Boolean))
    );
    const initLines = allMetaIds
      .map((id) => `fbq('init', ${options?.advancedMatching ? `'${id}', {}` : `'${id}'`});`)
      .join('\n');
    const noscriptTags = allMetaIds
      .map(
        (id) =>
          `<noscript><img height="1" width="1" style="display:none"\nsrc="https://www.facebook.com/tr?id=${id}&ev=PageView&noscript=1"\n/></noscript>`
      )
      .join('\n');
    const metaSnippet = `<!-- Meta (Facebook) Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
${initLines}
${testEventCode ? `fbq('dataProcessingOptions', []); // Test Event Code: ${testEventCode}` : ''}
${autoPV ? `fbq('track', 'PageView', {}, { eventID: 'pv-' + Date.now() });` : ''}
</script>
${noscriptTags}`;

    const tiktokSnippet = tiktokPixelId
      ? `
<!-- TikTok Pixel Code -->
<script>
!function (w, d, t) {
  w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];
  ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];
  ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};
  for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);
  ttq.load('${tiktokPixelId}');ttq.page();
}(window, document, 'ttq');
</script>`
      : '';

    const googleSnippet = googleTagId
      ? `
<!-- Google Tag (GA4 / Google Ads) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=${googleTagId}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', '${googleTagId}');
</script>`
      : '';

    return `${metaSnippet}${tiktokSnippet}${googleSnippet}`;
  }
}

export const pixelTracker = new PixelTracker();
