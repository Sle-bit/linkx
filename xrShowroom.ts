import * as THREE from 'three';
import * as xb from 'xrblocks';
import { pixelTracker } from './pixelTracker';

/**
 * 3D Spatial Showroom for MetaPages Salepage Studio.
 * Renders in XR with 3D product showcase and spatial analytics UI card.
 */
export class ShowroomScene extends xb.Script {
  private productGroup?: THREE.Group;
  private pedestal?: THREE.Mesh;
  private statsText?: xb.UIText;
  private buyButton?: xb.UIButton;
  private unsubscribe?: () => void;

  init() {
    this.add(new THREE.HemisphereLight(0xffffff, 0x334466, 3));
    const dirLight = new THREE.DirectionalLight(0xffffff, 2);
    dirLight.position.set(1, 3, 2);
    this.add(dirLight);

    // 3D Product Display
    this.productGroup = new THREE.Group();
    this.productGroup.position.set(0, 1.25, -1.2);

    // Pedestal
    const pedGeo = new THREE.CylinderGeometry(0.35, 0.4, 0.1, 32);
    const pedMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.6,
      roughness: 0.3,
    });
    this.pedestal = new THREE.Mesh(pedGeo, pedMat);
    this.pedestal.position.set(0, -0.05, 0);
    this.productGroup.add(this.pedestal);

    // Holographic Product Bottle / Trophy
    const bottleGeo = new THREE.CylinderGeometry(0.08, 0.09, 0.32, 24);
    const bottleMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48, // Rose red
      roughness: 0.2,
      metalness: 0.8,
    });
    const bottle = new THREE.Mesh(bottleGeo, bottleMat);
    bottle.position.set(0, 0.16, 0);

    // Cap
    const capGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.08, 24);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b, // Gold
      metalness: 0.9,
      roughness: 0.1,
    });
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.set(0, 0.36, 0);

    this.productGroup.add(bottle, cap);
    this.add(this.productGroup);

    // Spatial UI Card for Analytics & Test Purchase
    const counts = pixelTracker.getCounts();
    this.statsText = new xb.UIText({
      text: `PageView: ${counts.PageView} | Purchases: ${counts.Purchase} | Leads: ${counts.Lead}`,
      style: { fontSize: 16, textAlign: 'center', opacity: 0.9 },
    });

    this.buyButton = new xb.UIButton({
      label: 'Pinch / Click to Test Purchase (฿890)',
      icon: 'shopping_cart',
      style: { width: '100%', height: 44, borderRadius: 12 },
      onClick: () => {
        pixelTracker.track('Purchase', { value: 890, currency: 'THB' }, 'button_click');
        if (this.statsText) {
          const c = pixelTracker.getCounts();
          this.statsText.text = `PageView: ${c.PageView} | Purchases: ${c.Purchase} | Leads: ${c.Lead}`;
        }
      },
    });

    const card = new xb.UICard({
      size: { width: 0.65, height: 'auto' },
      manipulation: true,
      edge: true,
      style: { flexDirection: 'column', gap: 14, padding: 18, backgroundColor: 'rgba(15, 23, 42, 0.95)' },
      children: [
        new xb.UIText({
          text: 'MetaPages Spatial 3D Hub',
          style: { fontSize: 24, fontWeight: 'bold', textAlign: 'center' },
        }),
        new xb.UIText({
          text: 'ดูสินค้า 3 มิติ และตรวจวัด Facebook Pixel Real-time',
          style: { fontSize: 14, opacity: 0.75, textAlign: 'center' },
        }),
        this.statsText,
        this.buyButton,
      ],
    });
    card.position.set(0, 1.6, -1.2);
    this.add(card);

    this.unsubscribe = pixelTracker.subscribe(() => {
      if (this.statsText) {
        const c = pixelTracker.getCounts();
        this.statsText.text = `PageView: ${c.PageView} | Purchases: ${c.Purchase} | Leads: ${c.Lead}`;
      }
    });
  }

  update() {
    if (this.productGroup) {
      this.productGroup.rotation.y += 0.01;
    }
  }

  dispose() {
    if (this.unsubscribe) this.unsubscribe();
  }
}
