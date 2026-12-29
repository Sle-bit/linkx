export type TemplateCategory =
  | 'quickshop'
  | 'skincare'
  | 'supplement'
  | 'gadget'
  | 'course'
  | 'fashion';

export type BlockType =
  | 'header'
  | 'hero'
  | 'quickLinks'
  | 'countdown'
  | 'features'
  | 'video'
  | 'pricing'
  | 'reviews'
  | 'orderForm'
  | 'faq'
  | 'guarantee'
  | 'floatingBar';

export interface BaseBlock {
  id: string;
  type: BlockType;
  title?: string;
  subtitle?: string;
  visible: boolean;
}

export interface HeaderBlock extends BaseBlock {
  type: 'header';
  logoText: string;
  logoUrl?: string;
  announcementText: string;
  announcementUrl?: string;
  showPhone: boolean;
  phoneNumber: string;
  lineId: string;
  bgColor: string;
  textColor: string;
}

export interface HeroBlock extends BaseBlock {
  type: 'hero';
  badge: string;
  headline: string;
  subheadline: string;
  heroImageUrl: string;
  heroMediaType?: 'auto' | 'image' | 'gif' | 'video';
  heroAspectRatio?: 'auto' | '16/9' | '4/3' | '1/1' | '4/5' | '9/16';
  heroObjectFit?: 'contain' | 'cover';
  ctaText: string;
  ctaUrl?: string;
  ctaEvent?: string;
  ctaSubtext: string;
  ratingText: string;
  trustPoints: string[];
}

export interface QuickLinkItem {
  id: string;
  label: string;
  sublabel?: string;
  icon: string;
  url: string;
  style: 'primary' | 'glass';
  eventName: string;
}

export interface QuickLinksBlock extends BaseBlock {
  type: 'quickLinks';
  storeName: string;
  storeTagline: string;
  logoText: string;
  links: QuickLinkItem[];
  footerCredit?: string;
}

export interface CountdownBlock extends BaseBlock {
  type: 'countdown';
  urgencyText: string;
  hours: number;
  minutes: number;
  seconds: number;
  claimedPercent: number;
  stockLeft: number;
  accentColor: string;
  promoLinkText?: string;
  promoUrl?: string;
}

export interface FeatureItem {
  icon: string;
  title: string;
  description: string;
}

export interface FeaturesBlock extends BaseBlock {
  type: 'features';
  headline: string;
  description: string;
  features: FeatureItem[];
  layout: 'grid' | 'list';
}

export interface VideoBlock extends BaseBlock {
  type: 'video';
  headline: string;
  subheadline: string;
  videoUrl: string;
  posterImage: string;
  caption: string;
  mediaType?: 'auto' | 'image' | 'gif' | 'video';
  aspectRatio?: 'auto' | '16/9' | '4/3' | '1/1' | '4/5' | '9/16';
  objectFit?: 'contain' | 'cover';
  autoplay?: boolean;
  loop?: boolean;
  muted?: boolean;
  controls?: boolean;
  rounded?: boolean;
}

export interface PricingTier {
  id: string;
  name: string;
  badge?: string;
  price: number;
  originalPrice: number;
  saveAmount: number;
  description: string;
  items: string[];
  isPopular?: boolean;
  freeShipping?: boolean;
  image?: string;
}

export interface PricingBlock extends BaseBlock {
  type: 'pricing';
  headline: string;
  subheadline: string;
  tiers: PricingTier[];
}

export interface ReviewItem {
  name: string;
  avatar: string;
  rating: number;
  date: string;
  verified: boolean;
  reviewText: string;
  photoUrl?: string;
}

export interface ReviewsBlock extends BaseBlock {
  type: 'reviews';
  headline: string;
  averageRating: number;
  totalReviews: number;
  reviews: ReviewItem[];
}

export interface OrderFormBlock extends BaseBlock {
  type: 'orderForm';
  headline: string;
  subheadline: string;
  submitButtonText: string;
  defaultPackageId: string;
  showCodNotice: boolean;
  securityBadges: boolean;
}

export interface FAQItem {
  question: string;
  answer: string;
}

export interface FAQBlock extends BaseBlock {
  type: 'faq';
  headline: string;
  subheadline: string;
  faqs: FAQItem[];
}

export interface GuaranteeBlock extends BaseBlock {
  type: 'guarantee';
  headline: string;
  subheadline: string;
  guaranteeDays: number;
  badges: Array<{ icon: string; text: string }>;
}

export interface FloatingBarBlock extends BaseBlock {
  type: 'floatingBar';
  layout?: 'split' | 'classic';
  buttonText: string;
  priceText: string;
  lineButtonUrl: string;
  leftButtonText?: string;
  leftButtonColor?: string;
  leftButtonIcon?: string;
  leftButtonEvent?: string;
  rightButtonColor?: string;
  rightButtonUrl?: string;
  rightButtonEvent?: string;
  mediaUrl?: string;
  mediaType?: 'auto' | 'image' | 'gif' | 'video';
  mediaAspectRatio?: 'auto' | '16/9' | '4/3' | '1/1' | '4/5' | '9/16';
  mediaObjectFit?: 'contain' | 'cover';
  callNumber: string;
  showTimer: boolean;
}

export type SalepageBlock =
  | HeaderBlock
  | HeroBlock
  | QuickLinksBlock
  | CountdownBlock
  | FeaturesBlock
  | VideoBlock
  | PricingBlock
  | ReviewsBlock
  | OrderFormBlock
  | FAQBlock
  | GuaranteeBlock
  | FloatingBarBlock;

export type PixelPlatform = 'meta' | 'tiktok' | 'google';

export interface ExtraMetaPixel {
  id: string;
  pixelId: string;
  pixelName: string;
  testEventCode?: string;
  capiAccessToken?: string;
  isEnabled: boolean;
}

export interface PixelConfig {
  pixelId: string;
  pixelName: string;
  isEnabled: boolean;
  testEventCode?: string;
  capiAccessToken?: string;
  defaultEventName?: string;
  customEventName?: string;
  autoPageView?: boolean;
  advancedMatching?: boolean;
  currency?: string;
  extraMetaPixels?: ExtraMetaPixel[];
  tiktokPixelId?: string;
  tiktokEnabled?: boolean;
  googleTagId?: string;
  googleEnabled?: boolean;
}

export interface TrackedEventsCount {
  PageView: number;
  ViewContent: number;
  AddToCart: number;
  InitiateCheckout: number;
  Lead: number;
  Purchase: number;
  Contact: number;
  [key: string]: number;
}

export interface PixelEventLog {
  id: string;
  eventName: string;
  timestamp: string;
  value?: number;
  currency?: string;
  platforms?: PixelPlatform[];
  payload: Record<string, any>;
  source: 'browser' | 'button_click' | 'form_submit' | 'simulation';
}

export interface CustomerOrder {
  id: string;
  customerName: string;
  phone: string;
  address: string;
  packageName: string;
  amount: number;
  paymentMethod: 'COD' | 'PromptPay';
  status: 'pending' | 'confirmed' | 'shipped';
  timestamp: string;
}

export interface SalepageTheme {
  id?: string;
  name?: string;
  primaryColor: string;
  primaryHover: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  cardBgColor: string;
  textColor: string;
  mutedTextColor: string;
  borderRadius: string;
  isDark?: boolean;
}

export interface SalepageTemplate {
  id: string;
  category: TemplateCategory;
  name: string;
  tagline: string;
  businessType: string;
  thumbnail: string;
  theme: SalepageTheme;
  blocks: SalepageBlock[];
}
