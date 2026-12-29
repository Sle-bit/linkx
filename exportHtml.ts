import { SalepageTemplate } from './types';
import { PixelTracker } from './pixelTracker';
import { renderResponsiveMediaBlock, renderInlineMedia, sanitizeMediaUrl, normalizeUserUrl, escapeMediaAttr } from './mediaHelper';

export function generateExportHtml(
  template: SalepageTemplate,
  pixelId: string,
  testEventCode?: string,
  tiktokPixelId?: string,
  googleTagId?: string,
  profileImageUrl?: string,
  canonicalUrl?: string,
  pixelOptions?: { autoPageView?: boolean; advancedMatching?: boolean; currency?: string; extraMetaPixelIds?: string[] }
): string {
  const pixelCode = PixelTracker.generateScriptCode(
    pixelId || '1234567890',
    testEventCode,
    tiktokPixelId,
    googleTagId,
    pixelOptions
  );
  const defaultCurrency = pixelOptions?.currency || 'THB';
  const isDark = Boolean(template.theme.isDark);
  const containerBg = isDark ? template.theme.backgroundColor : '#ffffff';

  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${template.name}</title>
  ${canonicalUrl ? `<link rel="canonical" href="${escapeMediaAttr(canonicalUrl)}" />` : ''}
  <meta name="description" content="${template.tagline}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=Kanit:wght@300;400;500;600;700&family=Prompt:wght@300;400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css" />
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {
      theme: {
        extend: {
          fontFamily: {
            sans: ['Prompt', 'Kanit', 'sans-serif'],
            heading: ['Kanit', 'sans-serif'],
            mono: ['IBM Plex Mono', 'monospace'],
          },
          colors: {
            themePrimary: '${template.theme.primaryColor}',
            themeHover: '${template.theme.primaryHover}',
            themeBg: '${template.theme.backgroundColor}',
          }
        }
      }
    }
  </script>
  <style>
    body {
      background-color: ${isDark ? '#050202' : template.theme.backgroundColor};
      color: ${template.theme.textColor};
      font-family: 'Prompt', 'Kanit', sans-serif;
    }
    .pulse-btn {
      animation: pulse-shadow 2.2s infinite;
    }
    @keyframes pulse-shadow {
      0% { box-shadow: 0 0 0 0 ${template.theme.primaryColor}66; }
      70% { box-shadow: 0 0 0 14px ${template.theme.primaryColor}00; }
      100% { box-shadow: 0 0 0 0 ${template.theme.primaryColor}00; }
    }
    .glass-action {
      background: ${isDark ? 'rgba(28, 10, 10, 0.72)' : '#f8fafc'};
      border: 1px solid ${isDark ? 'rgba(255,255,255,0.12)' : '#e2e8f0'};
    }
  </style>
  ${pixelCode}
</head>
<body class="min-h-screen pb-24">

  <!-- Main Salepage Container -->
  <div class="max-w-xl mx-auto shadow-2xl overflow-hidden min-h-screen flex flex-col" style="background-color: ${containerBg}; color: ${template.theme.textColor};">
    ${renderBlocks(template, profileImageUrl)}
  </div>

  <!-- Order Confirmation Modal -->
  <div id="orderSuccessModal" class="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 hidden flex items-center justify-center p-4">
    <div class="bg-white rounded-2xl max-w-sm w-full p-6 text-center shadow-2xl border border-slate-200 text-slate-900">
      <div class="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center text-3xl mx-auto mb-4">
        <i class="fa-solid fa-circle-check"></i>
      </div>
      <h3 class="text-2xl font-bold font-heading mb-2">สั่งซื้อสำเร็จแล้ว</h3>
      <p class="text-slate-600 text-sm mb-4">
        เจ้าหน้าที่จะติดต่อกลับเพื่อยืนยันคำสั่งซื้อก่อนจัดส่ง สินค้าถึงใน 1-2 วันทำการ
      </p>
      <div class="bg-slate-50 p-4 rounded-xl text-left text-sm space-y-1 mb-5 border border-slate-200">
        <div class="flex justify-between">
          <span class="text-slate-500">แพ็กเกจ:</span>
          <span id="modalPackage" class="font-semibold text-slate-800">-</span>
        </div>
        <div class="flex justify-between">
          <span class="text-slate-500">ยอดชำระ:</span>
          <span id="modalPrice" class="font-bold font-mono text-rose-600 text-base">฿0</span>
        </div>
        <div class="flex justify-between">
          <span class="text-slate-500">ชื่อผู้รับ:</span>
          <span id="modalName" class="font-medium text-slate-800">-</span>
        </div>
        <div class="flex justify-between">
          <span class="text-slate-500">เบอร์โทรศัพท์:</span>
          <span id="modalPhone" class="font-medium font-mono text-slate-800">-</span>
        </div>
      </div>
      <button onclick="closeSuccessModal()" class="w-full py-3 bg-neutral-900 hover:bg-neutral-800 text-white font-semibold rounded-xl transition">
        ตกลง
      </button>
    </div>
  </div>

  <script>
    const _recentEvtMap = {};
    const _fbStandardEvents = new Set(['PageView','ViewContent','Lead','Contact','AddToCart','InitiateCheckout','Purchase','CompleteRegistration','Subscribe','Search','AddToWishlist','AddPaymentInfo','FindLocation','Schedule','StartTrial','SubmitApplication']);
    function trackAll(eventName, payload) {
      const safeName = (eventName || 'Lead').trim();
      const data = Object.assign({ currency: '${escapeMediaAttr(defaultCurrency)}' }, payload || {});
      const sig = safeName + '|' + (data.content_name || '') + '|' + (data.target_url || '') + '|' + (data.value ?? '');
      const now = Date.now();
      if (_recentEvtMap[sig] && now - _recentEvtMap[sig] < 650) return;
      _recentEvtMap[sig] = now;
      const eventId = 'evt-' + now + '-' + Math.random().toString(36).substring(2, 7);
      if (typeof fbq === 'function') {
        fbq(_fbStandardEvents.has(safeName) ? 'track' : 'trackCustom', safeName, data, { eventID: eventId });
      }
      if (window.ttq && typeof window.ttq.track === 'function') window.ttq.track(safeName, data, { event_id: eventId });
      if (typeof gtag === 'function') gtag('event', safeName, Object.assign({}, data, { event_id: eventId }));
    }

    function scrollToOrderForm(packageName, price) {
      trackAll('InitiateCheckout', {
        content_name: packageName || 'Product Package',
        value: price || 0,
        currency: 'THB'
      });
      const el = document.getElementById('orderFormSection');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }

    function selectPackage(tierId, name, price) {
      const radio = document.querySelector('input[name="selectedPackage"][value="' + tierId + '"]');
      if (radio) radio.checked = true;
      trackAll('AddToCart', {
        content_name: name,
        value: price,
        currency: 'THB'
      });
    }

    function submitOrder(e) {
      e.preventDefault();
      const form = e.target;
      const name = form.customerName.value;
      const phone = form.customerPhone.value;
      const address = form.customerAddress.value;
      const selectedPkgInput = form.querySelector('input[name="selectedPackage"]:checked');
      const pkgName = selectedPkgInput ? selectedPkgInput.dataset.name : 'แพ็กเกจสินค้า';
      const pkgPrice = selectedPkgInput ? parseFloat(selectedPkgInput.dataset.price) : 0;

      if (!name || !phone || !address) {
        return;
      }

      trackAll('Purchase', {
        content_name: pkgName,
        value: pkgPrice,
        currency: 'THB',
        num_items: 1
      });
      trackAll('Lead', {
        content_name: 'COD Order Submitted',
        value: pkgPrice,
        currency: 'THB'
      });

      document.getElementById('modalPackage').innerText = pkgName;
      document.getElementById('modalPrice').innerText = '฿' + pkgPrice.toLocaleString('th-TH');
      document.getElementById('modalName').innerText = name;
      document.getElementById('modalPhone').innerText = phone;
      document.getElementById('orderSuccessModal').classList.remove('hidden');

      form.reset();
    }

    function closeSuccessModal() {
      document.getElementById('orderSuccessModal').classList.add('hidden');
    }

    let totalSecs = 2 * 3600 + 38 * 60 + 45;
    setInterval(() => {
      if (totalSecs > 0) {
        totalSecs--;
        const h = Math.floor(totalSecs / 3600);
        const m = Math.floor((totalSecs % 3600) / 60);
        const s = totalSecs % 60;
        const elH = document.getElementById('cd-hours');
        const elM = document.getElementById('cd-mins');
        const elS = document.getElementById('cd-secs');
        if (elH) elH.innerText = String(h).padStart(2, '0');
        if (elM) elM.innerText = String(m).padStart(2, '0');
        if (elS) elS.innerText = String(s).padStart(2, '0');
      }
    }, 1000);
  </script>
</body>
</html>`;
}

function renderBlocks(template: SalepageTemplate, profileImageUrl?: string): string {
  const isDark = Boolean(template.theme.isDark);
  const surface = template.theme.cardBgColor;
  const muted = template.theme.mutedTextColor;
  const borderCol = isDark ? 'rgba(255,255,255,0.1)' : '#e5e7eb';

  return template.blocks
    .filter((b) => b.visible)
    .map((b) => {
      switch (b.type) {
        case 'header': {
          const logoHref = normalizeUserUrl(b.logoUrl || '');
          const annHref = normalizeUserUrl(b.announcementUrl || '');
          const logoEl = logoHref
            ? `<a href="${escapeMediaAttr(logoHref === '#liveOrderFormSection' ? '#orderFormSection' : logoHref)}" ${logoHref.startsWith('#') ? '' : 'target="_blank" rel="noopener noreferrer"'} onclick="trackAll('ViewContent', { content_name: '${escapeMediaAttr(b.logoText)}', target_url: '${escapeMediaAttr(logoHref)}' })" class="font-bold tracking-wide whitespace-nowrap hover:underline">${escapeMediaAttr(b.logoText)}</a>`
            : `<span class="font-bold tracking-wide whitespace-nowrap">${escapeMediaAttr(b.logoText)}</span>`;
          const annEl = annHref
            ? `<a href="${escapeMediaAttr(annHref === '#liveOrderFormSection' ? '#orderFormSection' : annHref)}" ${annHref.startsWith('#') ? '' : 'target="_blank" rel="noopener noreferrer"'} onclick="trackAll('ViewContent', { content_name: '${escapeMediaAttr(b.announcementText)}', target_url: '${escapeMediaAttr(annHref)}' })" class="truncate text-center opacity-85 hover:opacity-100 hover:underline">${escapeMediaAttr(b.announcementText)}</a>`
            : `<span class="truncate text-center opacity-85">${escapeMediaAttr(b.announcementText)}</span>`;
          return `
          <header class="py-2.5 px-4 text-xs font-medium sticky top-0 z-40" style="background-color: ${b.bgColor}; color: ${b.textColor}; border-bottom: 1px solid ${borderCol};">
            <div class="flex items-center justify-between gap-2">
              ${logoEl}
              ${annEl}
              ${b.showPhone ? `<a href="tel:${escapeMediaAttr(b.phoneNumber)}" onclick="trackAll('Contact', { type: 'phone', target_url: 'tel:${escapeMediaAttr(b.phoneNumber)}' })" class="font-semibold hover:underline whitespace-nowrap font-mono">${escapeMediaAttr(b.phoneNumber)}</a>` : ''}
            </div>
          </header>`;
        }

        case 'quickLinks': {
          const safeAvatar = sanitizeMediaUrl(profileImageUrl || '');
          const avatarHtml = safeAvatar
            ? `<img src="${escapeMediaAttr(safeAvatar)}" alt="${escapeMediaAttr(b.storeName)}" class="w-20 h-20 mx-auto rounded-full object-cover shadow-xl mb-4 border-2" style="border-color: ${template.theme.primaryColor};" />`
            : `<div class="w-20 h-20 mx-auto rounded-2xl flex items-center justify-center font-heading font-extrabold text-4xl shadow-xl mb-4" style="background-color: ${isDark ? '#fafafa' : template.theme.primaryColor}; color: ${isDark ? template.theme.primaryColor : '#ffffff'};">${escapeMediaAttr(b.logoText)}</div>`;
          return `
          <section class="px-6 py-10 text-center" style="background: ${isDark ? 'radial-gradient(100% 70% at 50% 0%, ' + template.theme.primaryColor + '33 0%, ' + template.theme.backgroundColor + ' 65%)' : template.theme.backgroundColor};">
            ${avatarHtml}
            <h1 class="text-2xl font-bold font-heading mb-1.5">${escapeMediaAttr(b.storeName)}</h1>
            <p class="text-sm mb-7 max-w-sm mx-auto" style="color: ${muted};">${escapeMediaAttr(b.storeTagline)}</p>
            <div class="space-y-3 max-w-sm mx-auto">
              ${b.links
                .map((link) => {
                  const isPrimary = link.style === 'primary';
                  const normalized = normalizeUserUrl(link.url) || '#orderFormSection';
                  const href = normalized === '#liveOrderFormSection' ? '#orderFormSection' : normalized;
                  const isExternal = !href.startsWith('#');
                  const iconClass = link.icon.includes('fa-brands') ? link.icon : `fa-solid ${link.icon}`;
                  return `
                  <a href="${escapeMediaAttr(href)}" ${isExternal ? 'target="_blank" rel="noopener noreferrer"' : ''} onclick="trackAll('${link.eventName}', { content_name: '${escapeMediaAttr(link.label)}', target_url: '${escapeMediaAttr(href)}' })" class="flex items-center justify-between px-4 py-3.5 rounded-2xl font-semibold text-sm transition ${isPrimary ? 'text-white shadow-lg pulse-btn' : 'glass-action'}" style="${isPrimary ? `background-color: ${template.theme.primaryColor};` : ''}">
                    <div class="flex items-center gap-3 text-left min-w-0">
                      <span class="w-9 h-9 rounded-xl flex items-center justify-center text-base shrink-0" style="background-color: ${isPrimary ? 'rgba(255,255,255,0.2)' : template.theme.primaryColor + '22'}; color: ${isPrimary ? '#fff' : template.theme.primaryColor};">
                        <i class="${iconClass}"></i>
                      </span>
                      <div class="min-w-0">
                        <span class="block truncate">${escapeMediaAttr(link.label)}</span>
                        ${link.sublabel ? `<span class="block text-[11px] font-normal opacity-75 truncate">${escapeMediaAttr(link.sublabel)}</span>` : ''}
                      </div>
                    </div>
                    <i class="fa-solid ${isExternal ? 'fa-arrow-up-right-from-square' : 'fa-chevron-right'} text-xs opacity-70 shrink-0 ml-2"></i>
                  </a>`;
                })
                .join('')}
            </div>
            ${b.footerCredit ? `<p class="text-xs mt-7 opacity-60">${escapeMediaAttr(b.footerCredit)}</p>` : ''}
          </section>`;
        }

        case 'hero':
          return `
          <section class="p-6 text-center" style="background-color: ${template.theme.backgroundColor};">
            ${b.badge ? `<p class="text-xs font-medium mb-2" style="color: ${template.theme.primaryColor};">${b.badge}</p>` : ''}
            <h1 class="text-2xl sm:text-3xl font-bold font-heading leading-tight mb-3">${b.headline}</h1>
            <p class="text-sm mb-5 leading-relaxed" style="color: ${muted};">${b.subheadline}</p>
            <div class="mb-6">
              ${renderInlineMedia({
                url: b.heroImageUrl,
                alt: b.headline || 'Hero',
                mediaType: b.heroMediaType || 'auto',
                aspectRatio: b.heroAspectRatio || 'auto',
                objectFit: b.heroObjectFit || 'contain',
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
            ${(() => {
              const heroHref = normalizeUserUrl(b.ctaUrl || '');
              const heroEvent = b.ctaEvent || 'InitiateCheckout';
              if (heroHref && !heroHref.startsWith('#')) {
                return `<a href="${escapeMediaAttr(heroHref)}" target="_blank" rel="noopener noreferrer" onclick="trackAll('${heroEvent}', { content_name: '${escapeMediaAttr(b.ctaText)}', target_url: '${escapeMediaAttr(heroHref)}', value: 890, currency: 'THB' })" class="w-full py-4 px-6 rounded-xl font-bold text-base text-white shadow-lg transition active:scale-95 pulse-btn flex items-center justify-center" style="background-color: ${template.theme.primaryColor}">${escapeMediaAttr(b.ctaText)}</a>`;
              }
              return `<button onclick="scrollToOrderForm('${escapeMediaAttr(b.ctaText)}', 890)" class="w-full py-4 px-6 rounded-xl font-bold text-base text-white shadow-lg transition active:scale-95 pulse-btn" style="background-color: ${template.theme.primaryColor}">${escapeMediaAttr(b.ctaText)}</button>`;
            })()}
            <p class="text-xs mt-2.5" style="color: ${muted};">${b.ctaSubtext}</p>
            <div class="mt-5 pt-4 flex flex-col gap-2 text-left" style="border-top: 1px solid ${borderCol};">
              ${b.trustPoints.map((pt) => `<div class="flex items-center text-xs"><i class="fa-solid fa-circle-check mr-2" style="color: ${template.theme.primaryColor};"></i> ${pt}</div>`).join('')}
            </div>
          </section>`;

        case 'countdown': {
          const promoHref = normalizeUserUrl(b.promoUrl || '');
          const promoLabel = b.promoLinkText || 'รับสิทธิ์โปรโมชั่นนี้เลย';
          const promoTarget = promoHref === '#liveOrderFormSection' ? '#orderFormSection' : promoHref;
          return `
          <section class="p-4 mx-4 my-3 rounded-2xl text-center" style="background-color: ${surface}; border: 1px solid ${borderCol};">
            <div class="text-xs font-semibold mb-2.5">${b.urgencyText}</div>
            <div class="flex justify-center items-center gap-2 mb-3">
              <div class="rounded-lg px-3 py-1.5 font-bold font-mono text-xl" style="background-color: ${isDark ? '#070303' : '#111827'}; color: #fff;"><span id="cd-hours">${String(b.hours).padStart(2, '0')}</span><span class="text-[10px] block font-sans font-normal opacity-60">ชม.</span></div>
              <span class="font-bold text-lg opacity-60">:</span>
              <div class="rounded-lg px-3 py-1.5 font-bold font-mono text-xl" style="background-color: ${isDark ? '#070303' : '#111827'}; color: #fff;"><span id="cd-mins">${String(b.minutes).padStart(2, '0')}</span><span class="text-[10px] block font-sans font-normal opacity-60">นาที</span></div>
              <span class="font-bold text-lg opacity-60">:</span>
              <div class="rounded-lg px-3 py-1.5 font-bold font-mono text-xl" style="background-color: ${isDark ? '#070303' : '#111827'}; color: #fff;"><span id="cd-secs">${String(b.seconds).padStart(2, '0')}</span><span class="text-[10px] block font-sans font-normal opacity-60">วิ</span></div>
            </div>
            <div class="w-full h-2 rounded-full overflow-hidden" style="background-color: ${isDark ? 'rgba(255,255,255,0.1)' : '#e5e7eb'};">
              <div class="h-full rounded-full" style="width: ${b.claimedPercent}%; background-color: ${template.theme.primaryColor};"></div>
            </div>
            <div class="flex justify-between text-[11px] mt-1.5" style="color: ${muted};">
              <span>สั่งซื้อแล้ว ${b.claimedPercent}%</span>
              <span class="font-semibold" style="color: ${template.theme.accentColor};">เหลือ ${b.stockLeft} ชุด</span>
            </div>
            ${
              promoTarget
                ? `<a href="${escapeMediaAttr(promoTarget)}" ${promoTarget.startsWith('#') ? '' : 'target="_blank" rel="noopener noreferrer"'} onclick="trackAll('InitiateCheckout', { content_name: '${escapeMediaAttr(promoLabel)}', target_url: '${escapeMediaAttr(promoTarget)}' })" class="mt-3 w-full py-2 px-4 rounded-xl text-xs font-bold text-white transition active:scale-95 flex items-center justify-center gap-1.5" style="background-color: ${template.theme.primaryColor};">${escapeMediaAttr(promoLabel)}</a>`
                : ''
            }
          </section>`;
        }

        case 'features':
          return `
          <section class="p-6" style="background-color: ${template.theme.backgroundColor};">
            <h2 class="text-xl font-bold font-heading text-center mb-1">${b.headline}</h2>
            <p class="text-xs text-center mb-6" style="color: ${muted};">${b.description}</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              ${b.features
                .map(
                  (f) => `
                <div class="p-4 rounded-xl" style="background-color: ${surface}; border: 1px solid ${borderCol};">
                  <div class="w-9 h-9 rounded-lg flex items-center justify-center text-white mb-3 text-sm" style="background-color: ${template.theme.primaryColor}">
                    <i class="fa-solid ${f.icon}"></i>
                  </div>
                  <h4 class="font-semibold text-sm mb-1">${f.title}</h4>
                  <p class="text-xs leading-relaxed" style="color: ${muted};">${f.description}</p>
                </div>`
                )
                .join('')}
            </div>
          </section>`;

        case 'video':
          return renderResponsiveMediaBlock(b, {
            bgColor: template.theme.backgroundColor,
            surfaceColor: surface,
            textColor: template.theme.textColor,
            mutedColor: muted,
            borderColor: borderCol,
          });

        case 'pricing':
          return `
          <section class="p-6" id="pricingSection" style="background-color: ${template.theme.backgroundColor};">
            <h2 class="text-xl font-bold font-heading text-center mb-1">${b.headline}</h2>
            <p class="text-xs text-center mb-6" style="color: ${muted};">${b.subheadline}</p>
            <div class="space-y-3.5">
              ${b.tiers
                .map(
                  (tier) => `
                <div class="relative p-5 rounded-2xl transition cursor-pointer" style="background-color: ${surface}; border: 1px solid ${tier.isPopular ? template.theme.primaryColor : borderCol};" onclick="selectPackage('${tier.id}', '${tier.name}', ${tier.price})">
                  <div class="flex items-start justify-between mb-3 gap-3">
                    <div>
                      ${tier.badge ? `<p class="text-[11px] font-semibold mb-1" style="color: ${template.theme.primaryColor};">${tier.badge}</p>` : ''}
                      <h3 class="font-bold text-base">${tier.name}</h3>
                      <p class="text-xs" style="color: ${muted};">${tier.description}</p>
                    </div>
                    <div class="text-right shrink-0">
                      <div class="text-2xl font-bold font-mono" style="color: ${template.theme.primaryColor}">฿${tier.price.toLocaleString('th-TH')}</div>
                      <div class="text-xs line-through font-mono opacity-50">฿${tier.originalPrice.toLocaleString('th-TH')}</div>
                    </div>
                  </div>
                  <ul class="text-xs space-y-1.5 mb-4 pt-3" style="border-top: 1px solid ${borderCol}; color: ${muted};">
                    ${tier.items.map((item) => `<li class="flex items-center"><i class="fa-solid fa-check mr-2" style="color: ${template.theme.primaryColor};"></i> ${item}</li>`).join('')}
                  </ul>
                  <button onclick="scrollToOrderForm('${tier.name}', ${tier.price})" class="w-full py-2.5 rounded-xl font-semibold text-sm text-white transition active:scale-95" style="background-color: ${tier.isPopular ? template.theme.primaryColor : isDark ? '#2a1616' : '#1f2937'}">
                    เลือกแพ็กเกจนี้
                  </button>
                </div>`
                )
                .join('')}
            </div>
          </section>`;

        case 'orderForm':
          return `
          <section class="p-6" id="orderFormSection" style="background-color: ${surface}; border-top: 1px solid ${borderCol};">
            <div class="text-center mb-6">
              <p class="text-xs font-medium mb-1.5" style="color: ${template.theme.primaryColor};">เก็บเงินปลายทาง · ส่งฟรีทั่วไทย</p>
              <h2 class="text-xl font-bold font-heading">${b.headline}</h2>
              <p class="text-xs mt-1" style="color: ${muted};">${b.subheadline}</p>
            </div>

            <form onsubmit="submitOrder(event)" class="space-y-4">
              <div class="space-y-2 mb-4">
                <label class="block text-xs font-semibold">1. เลือกแพ็กเกจ</label>
                <div class="space-y-2">
                  <label class="flex items-center justify-between p-3 rounded-xl cursor-pointer" style="border: 1px solid ${borderCol}; background-color: ${template.theme.backgroundColor};">
                    <div class="flex items-center gap-3">
                      <input type="radio" name="selectedPackage" value="tier-1" data-name="เซ็ตทดลอง 1 ชิ้น" data-price="490" />
                      <span class="text-sm">เซ็ตทดลอง (1 ชิ้น)</span>
                    </div>
                    <span class="font-bold font-mono text-sm">฿490</span>
                  </label>
                  <label class="flex items-center justify-between p-3 rounded-xl cursor-pointer" style="border: 1px solid ${template.theme.primaryColor}; background-color: ${template.theme.backgroundColor};">
                    <div class="flex items-center gap-3">
                      <input type="radio" name="selectedPackage" value="tier-2" data-name="เซ็ตขายดี 2 แถม 1" data-price="890" checked />
                      <span class="text-sm font-semibold">เซ็ตขายดี 2 แถม 1</span>
                    </div>
                    <span class="font-bold font-mono text-base" style="color: ${template.theme.primaryColor};">฿890</span>
                  </label>
                  <label class="flex items-center justify-between p-3 rounded-xl cursor-pointer" style="border: 1px solid ${borderCol}; background-color: ${template.theme.backgroundColor};">
                    <div class="flex items-center gap-3">
                      <input type="radio" name="selectedPackage" value="tier-3" data-name="เซ็ตซูเปอร์คุ้ม 3 แถม 2" data-price="1290" />
                      <span class="text-sm">เซ็ตซูเปอร์คุ้ม 3 แถม 2</span>
                    </div>
                    <span class="font-bold font-mono text-sm">฿1,290</span>
                  </label>
                </div>
              </div>

              <div class="space-y-3">
                <label class="block text-xs font-semibold">2. ข้อมูลจัดส่งสินค้า</label>
                <input type="text" name="customerName" required placeholder="ชื่อ-นามสกุล ผู้รับสินค้า" class="w-full px-4 py-3 text-sm rounded-xl focus:outline-none" style="border: 1px solid ${borderCol}; background-color: ${template.theme.backgroundColor}; color: ${template.theme.textColor};" />
                <input type="tel" name="customerPhone" required placeholder="เบอร์โทรศัพท์ติดต่อ" class="w-full px-4 py-3 text-sm rounded-xl focus:outline-none" style="border: 1px solid ${borderCol}; background-color: ${template.theme.backgroundColor}; color: ${template.theme.textColor};" />
                <textarea name="customerAddress" required rows="3" placeholder="ที่อยู่จัดส่งครบถ้วน" class="w-full px-4 py-3 text-sm rounded-xl focus:outline-none" style="border: 1px solid ${borderCol}; background-color: ${template.theme.backgroundColor}; color: ${template.theme.textColor};"></textarea>
              </div>

              <button type="submit" class="w-full py-4 rounded-xl font-bold text-base text-white shadow-xl transition active:scale-95 pulse-btn" style="background-color: ${template.theme.primaryColor}">
                ${b.submitButtonText}
              </button>
            </form>
          </section>`;

        case 'faq':
          return `
          <section class="p-6" style="background-color: ${template.theme.backgroundColor};">
            <h2 class="text-xl font-bold font-heading text-center mb-5">${b.headline}</h2>
            <div class="space-y-2.5">
              ${b.faqs
                .map(
                  (faq) => `
                <details class="p-4 rounded-xl group" style="background-color: ${surface}; border: 1px solid ${borderCol};">
                  <summary class="font-semibold text-sm cursor-pointer list-none flex justify-between items-center">
                    <span>${faq.question}</span>
                    <i class="fa-solid fa-chevron-down text-xs opacity-60 group-open:rotate-180 transition-transform"></i>
                  </summary>
                  <p class="text-xs mt-2.5 pt-2.5 leading-relaxed" style="border-top: 1px solid ${borderCol}; color: ${muted};">${faq.answer}</p>
                </details>`
                )
                .join('')}
            </div>
          </section>`;

        case 'floatingBar': {
          const layout = b.layout || 'split';
          const leftText = b.leftButtonText || 'แชท LINE';
          const leftColor = b.leftButtonColor || '#00C853';
          const leftEvent = b.leftButtonEvent || 'Contact';
          const rightText = b.buttonText || 'สั่งซื้อทันที';
          const rightColor = b.rightButtonColor || template.theme.primaryColor;
          const rightUrl = b.rightButtonUrl || '#orderFormSection';
          const rightEvent = b.rightButtonEvent || 'InitiateCheckout';
          const safeLineUrl = sanitizeMediaUrl(b.lineButtonUrl) || 'https://line.me';
          const barBg = isDark ? 'rgba(13, 5, 5, 0.96)' : 'rgba(255, 255, 255, 0.97)';
          const mediaStrip = b.mediaUrl
            ? `<div class="mb-2">${renderInlineMedia({
                url: b.mediaUrl,
                alt: 'Promo Media',
                mediaType: b.mediaType || 'auto',
                aspectRatio: b.mediaAspectRatio || 'auto',
                objectFit: b.mediaObjectFit || 'contain',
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
            ? `<button onclick="trackAll('${escapeMediaAttr(rightEvent)}', { content_name: '${escapeMediaAttr(rightText)}' }); scrollToOrderForm('${escapeMediaAttr(rightText)}', 890)" class="w-full py-3 px-3 rounded-xl font-bold text-sm text-white shadow-md active:scale-95 transition whitespace-nowrap truncate" style="background-color: ${rightColor}">${escapeMediaAttr(rightText)}</button>`
            : `<a href="${escapeMediaAttr(sanitizeMediaUrl(rightUrl) || '#orderFormSection')}" target="_blank" rel="noopener noreferrer" onclick="trackAll('${escapeMediaAttr(rightEvent)}', { content_name: '${escapeMediaAttr(rightText)}', target_url: '${escapeMediaAttr(rightUrl)}' })" class="w-full py-3 px-3 rounded-xl font-bold text-sm text-white shadow-md active:scale-95 transition whitespace-nowrap truncate flex items-center justify-center" style="background-color: ${rightColor}">${escapeMediaAttr(rightText)}</a>`;

          if (layout === 'classic') {
            return `
            <div class="fixed bottom-0 inset-x-0 backdrop-blur-md py-2.5 px-3 z-40 shadow-2xl max-w-xl mx-auto" style="background-color: ${barBg}; border-top: 1px solid ${borderCol}; padding-bottom: max(0.625rem, env(safe-area-inset-bottom));">
              ${mediaStrip}
              <div class="flex items-center justify-between gap-3">
                <div class="flex flex-col min-w-0">
                  <span class="text-[11px]" style="color: ${muted};">โปรโมชั่นวันนี้</span>
                  <span class="text-sm font-bold truncate">${escapeMediaAttr(b.priceText)}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <a href="${escapeMediaAttr(safeLineUrl)}" target="_blank" rel="noopener noreferrer" onclick="trackAll('${escapeMediaAttr(leftEvent)}', { type: 'line', content_name: '${escapeMediaAttr(leftText)}' })" class="w-10 h-10 text-white rounded-xl hover:opacity-90 transition flex items-center justify-center" style="background-color: ${leftColor}">
                    <i class="fa-brands fa-line text-lg"></i>
                  </a>
                  <button onclick="trackAll('${escapeMediaAttr(rightEvent)}', { content_name: '${escapeMediaAttr(rightText)}' }); scrollToOrderForm('${escapeMediaAttr(rightText)}', 890)" class="py-2.5 px-5 rounded-xl font-bold text-sm text-white shadow-md active:scale-95 transition whitespace-nowrap" style="background-color: ${rightColor}">
                    ${escapeMediaAttr(rightText)}
                  </button>
                </div>
              </div>
            </div>`;
          }

          return `
          <div class="fixed bottom-0 inset-x-0 backdrop-blur-md p-2.5 z-40 shadow-2xl max-w-xl mx-auto" style="background-color: ${barBg}; border-top: 1px solid ${borderCol}; padding-bottom: max(0.625rem, env(safe-area-inset-bottom));">
            ${mediaStrip}
            <div class="grid grid-cols-2 gap-2.5 w-full">
              <a href="${escapeMediaAttr(safeLineUrl)}" target="_blank" rel="noopener noreferrer" onclick="trackAll('${escapeMediaAttr(leftEvent)}', { type: 'line', content_name: '${escapeMediaAttr(leftText)}' })" class="w-full py-3 px-3 rounded-xl font-bold text-sm text-white shadow-md hover:opacity-95 active:scale-95 transition flex items-center justify-center gap-1.5 whitespace-nowrap truncate" style="background-color: ${leftColor}">
                <span>${escapeMediaAttr(leftText)}</span>
              </a>
              ${rightAction}
            </div>
          </div>`;
        }

        default:
          return '';
      }
    })
    .join('\n');
}
