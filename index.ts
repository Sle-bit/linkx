import * as xb from 'xrblocks';
import { SalepageStudio } from './salepageStudio';
import { ShowroomScene } from './xrShowroom';
import { pixelTracker } from './pixelTracker';

let xrInitialized = false;

export function launchXrShowroom() {
  if (xrInitialized) {
    return;
  }
  xrInitialized = true;
  try {
    const options = new xb.Options();
    options.setAppTitle('XLINKX Studio 3D Showroom');
    options.setAppDescription('ดูตัวอย่างสินค้า 3 มิติ และทดสอบอีเวนต์ Pixel ในโหมด XR');
    xb.add(new ShowroomScene());
    xb.init(options);
  } catch (err) {
    xrInitialized = false;
    console.warn('XR Blocks init:', err);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const root = document.getElementById('root');
  if (root) {
    const studio = new SalepageStudio(root);
    window.salepageStudio = studio;
    window.pixelTracker = pixelTracker;
    (window as any).launchXrShowroom = launchXrShowroom;
  }
});
