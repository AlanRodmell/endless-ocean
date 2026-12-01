import * as THREE from "three";

const lerp = (a, b, t) => a + (b - a) * t;

// Subtle canvas grain helper so the Trawlerman's stylized palette catches natural deck & sun light
function makeFabricMat(colorHex, roughness = 0.82, metalness = 0, grain = 0.045) {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d");
  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, S, S);

  for (let y = 0; y < S; y += 3) {
    ctx.fillStyle = `rgba(0,0,0,${grain * 0.55})`;
    ctx.fillRect(0, y, S, 1);
  }
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle =
      Math.random() > 0.5
        ? `rgba(255,250,235,${grain * 0.7})`
        : `rgba(10,12,15,${grain * 0.85})`;
    ctx.fillRect(
      Math.random() * S,
      Math.random() * S,
      4 + Math.random() * 18,
      2 + Math.random() * 5,
    );
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;

  return new THREE.MeshStandardMaterial({
    map,
    roughness,
    metalness,
  });
}

/**
 * TrawlermanCharacter
 * Adapted directly from the Stylized-Realistic Trawlerman design,
 * with grounded sole height, horizontal neck/waist torus alignment,
 * and a 6-segment flexible parabolic sea-fishing rod in the right hand.
 */
export class TrawlermanCharacter extends THREE.Group {
  constructor(options = {}) {
    super();
    this.name = "Trawlerman";
    // 0.84 scale puts hat crown at ~1.89m (clears 2.06m cabin door & matches 1.06m stern rail)
    this.scale.setScalar(options.scale ?? 0.84);
    this.deckMats = options.deckMats || null;

    this._buildMaterials();
    this._buildCharacter();
    this._buildFlexibleRod();
  }

  _buildMaterials() {
    const plain = (color, roughness = 0.82, metalness = 0) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness });

    this.m = {
      oilskin: makeFabricMat("#d59b32", 0.54, 0.03, 0.05),
      oilskinDark: makeFabricMat("#9d6824", 0.64, 0.04, 0.05),
      trousers: makeFabricMat("#263d48", 0.76, 0.03, 0.045),
      boot: plain("#171f22", 0.68, 0.05),
      bootSole: plain("#3d3126", 0.88, 0.02),
      skin: plain("#b77f61", 0.74, 0.02),
      skinShadow: plain("#875a48", 0.78, 0.02),
      beard: makeFabricMat("#51443b", 0.9, 0.0, 0.08),
      hat: makeFabricMat("#26333a", 0.88, 0.0, 0.07),
      trim: makeFabricMat("#d9c18a", 0.86, 0.0, 0.06),
      rope: this.deckMats?.rope || makeFabricMat("#b99a62", 0.9, 0.0, 0.08),
      metal: this.deckMats?.stainless || plain("#66747a", 0.38, 0.7),
      brass: this.deckMats?.brass || plain("#c29b48", 0.42, 0.8),
      wood: this.deckMats?.benchTimber || plain("#80532f", 0.78, 0.04),
      rodBlank: this.deckMats?.darkSteel || plain("#273138", 0.36, 0.45),
      eye: plain("#282522", 0.35, 0.05),
    };
  }

  _mesh(geometry, material, parent, name, pos = [0, 0, 0]) {
    const o = new THREE.Mesh(geometry, material);
    o.name = name;
    o.position.set(...pos);
    o.castShadow = true;
    o.receiveShadow = true;
    parent.add(o);
    return o;
  }

  _capsule(parent, name, a, b, radius, material, radial = 12) {
    const start = new THREE.Vector3(...a);
    const end = new THREE.Vector3(...b);
    const d = new THREE.Vector3().subVectors(end, start);
    const mesh = this._mesh(
      new THREE.CapsuleGeometry(
        radius,
        Math.max(0.001, d.length() - radius * 2),
        5,
        radial,
      ),
      material,
      parent,
      name,
    );
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return mesh;
  }

  _buildCharacter() {
    this.body = new THREE.Group();
    this.body.name = "BodyRoot";
    this.add(this.body);

    // Offset hips & torso by +0.08m so boot soles rest dead-flush at y = 0 on deck planks
    const groundLift = 0.08;

    this.leftLeg = this._makeLeg("Left", -0.19, groundLift);
    this.rightLeg = this._makeLeg("Right", 0.19, groundLift);

    // Capsule Torso & Waterproof Oilskin Jacket
    this.torso = new THREE.Group();
    this.torso.name = "TorsoPivot";
    this.torso.position.set(0, 1.18 + groundLift, 0);
    this.body.add(this.torso);

    this._mesh(
      new THREE.CapsuleGeometry(0.31, 0.57, 6, 16),
      this.m.oilskin,
      this.torso,
      "OilskinJacket",
      [0, 0.03, 0],
    );
    this._mesh(
      new THREE.BoxGeometry(0.055, 0.59, 0.03),
      this.m.oilskinDark,
      this.torso,
      "JacketZip",
      [0, 0.02, 0.302],
    );
    // Rounded lower jacket hem band wrapping cleanly around capsule waist
    this._mesh(
      new THREE.CylinderGeometry(0.322, 0.328, 0.11, 16),
      this.m.oilskinDark,
      this.torso,
      "JacketHem",
      [0, -0.26, 0],
    );

    // Fleece/knit storm collar laid horizontally around neck + rounded broad shoulders
    const collar = this._mesh(
      new THREE.TorusGeometry(0.175, 0.052, 8, 18, Math.PI * 1.35),
      this.m.trim,
      this.torso,
      "Collar",
      [0, 0.33, -0.01],
    );
    collar.rotation.set(Math.PI * 0.5, 0, Math.PI * 0.825);

    this._capsule(
      this.torso,
      "Shoulders",
      [-0.27, 0.25, 0],
      [0.27, 0.25, 0],
      0.105,
      this.m.oilskin,
      12,
    );

    // Twin chest pockets + metal snap buttons
    for (const s of [-1, 1]) {
      const pkt = this._mesh(
        new THREE.BoxGeometry(0.15, 0.16, 0.04),
        this.m.oilskinDark,
        this.torso,
        `ChestPocket${s}`,
        [s * 0.155, 0.1, 0.285],
      );
      pkt.rotation.y = s * 0.22;
      this._mesh(
        new THREE.SphereGeometry(0.022, 8, 6),
        this.m.metal,
        this.torso,
        `PocketButton${s}`,
        [s * 0.16, 0.13, 0.31],
      );
    }

    this.leftArm = this._makeArm("Left", -1);
    this.rightArm = this._makeArm("Right", 1);

    // Neck & Stylized-Realistic Weathered Head
    this.neck = this._mesh(
      new THREE.CylinderGeometry(0.095, 0.11, 0.17, 12),
      this.m.skin,
      this.torso,
      "Neck",
      [0, 0.43, 0],
    );
    this.head = new THREE.Group();
    this.head.name = "HeadPivot";
    this.head.position.set(0, 0.6, 0.01);
    this.torso.add(this.head);

    this._mesh(
      new THREE.SphereGeometry(0.205, 18, 14),
      this.m.skin,
      this.head,
      "WeatheredFace",
      [0, 0.02, 0],
    );

    // Ears, eyes & heavy brows
    for (const s of [-1, 1]) {
      this._mesh(
        new THREE.SphereGeometry(0.044, 10, 8),
        this.m.skinShadow,
        this.head,
        `Ear${s}`,
        [s * 0.2, 0.015, 0],
      );
      this._mesh(
        new THREE.SphereGeometry(0.018, 8, 6),
        this.m.eye,
        this.head,
        `Eye${s}`,
        [s * 0.074, 0.065, 0.182],
      );
      const brow = this._mesh(
        new THREE.BoxGeometry(0.066, 0.02, 0.026),
        this.m.beard,
        this.head,
        `Brow${s}`,
        [s * 0.075, 0.106, 0.18],
      );
      brow.rotation.z = -s * 0.09;
    }

    // Weathered nose angled forward (+Z)
    const nose = this._mesh(
      new THREE.ConeGeometry(0.034, 0.09, 10),
      this.m.skinShadow,
      this.head,
      "Nose",
      [0, 0.02, 0.21],
    );
    nose.rotation.x = Math.PI * 0.42;

    // Full scruffy sea-beard + tapered point + moustache
    const beardMass = this._mesh(
      new THREE.SphereGeometry(0.172, 14, 10),
      this.m.beard,
      this.head,
      "BeardMass",
      [0, -0.095, 0.095],
    );
    beardMass.scale.set(1.02, 0.92, 0.98);

    const beardPt = this._mesh(
      new THREE.ConeGeometry(0.115, 0.22, 10),
      this.m.beard,
      this.head,
      "BeardPoint",
      [0, -0.21, 0.105],
    );
    beardPt.rotation.x = Math.PI; // taper downward!

    const stache = this._mesh(
      new THREE.SphereGeometry(0.085, 12, 8),
      this.m.beard,
      this.head,
      "Moustache",
      [0, -0.022, 0.185],
    );
    stache.scale.set(1.15, 0.55, 0.65);

    // Dark slate Woolly Hat + contrasting rolled sand/cream cuff
    const hat = this._mesh(
      new THREE.SphereGeometry(0.208, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
      this.m.hat,
      this.head,
      "WoollyHat",
      [0, 0.145, -0.005],
    );
    hat.rotation.x = -0.12;

    const cuff = this._mesh(
      new THREE.TorusGeometry(0.198, 0.036, 10, 22),
      this.m.trim,
      this.head,
      "HatCuff",
      [0, 0.135, 0],
    );
    cuff.rotation.x = Math.PI * 0.5 - 0.12;

    // Horizontal coiled waist rope belt + hip utility pouch
    const waistRope = this._mesh(
      new THREE.TorusGeometry(0.325, 0.032, 8, 22),
      this.m.rope,
      this.torso,
      "WaistRope",
      [0, -0.2, 0],
    );
    waistRope.rotation.x = Math.PI * 0.5;

    this._mesh(
      new THREE.BoxGeometry(0.13, 0.18, 0.11),
      this.m.oilskinDark,
      this.torso,
      "UtilityPouch",
      [-0.31, -0.2, 0.1],
    );
  }

  _makeLeg(side, x, groundLift) {
    const hip = new THREE.Group();
    hip.name = `${side}Hip`;
    hip.position.set(x, 0.92 + groundLift, 0);
    this.body.add(hip);

    this._capsule(
      hip,
      `${side}Trousers`,
      [0, 0, 0],
      [0, -0.43, 0],
      0.115,
      this.m.trousers,
    );

    const knee = new THREE.Group();
    knee.name = `${side}Knee`;
    knee.position.set(0, -0.4, 0);
    hip.add(knee);

    this._capsule(
      knee,
      `${side}LowerLeg`,
      [0, 0, 0],
      [0, -0.34, 0],
      0.095,
      this.m.trousers,
    );
    this._mesh(
      new THREE.CylinderGeometry(0.105, 0.11, 0.26, 12),
      this.m.boot,
      knee,
      `${side}Wellington`,
      [0, -0.45, 0.025],
    );
    // Sculpted rounded Wellington boot foot + sole
    const foot = this._mesh(
      new THREE.CapsuleGeometry(0.082, 0.14, 5, 10),
      this.m.boot,
      knee,
      `${side}BootFoot`,
      [0, -0.555, 0.075],
    );
    foot.rotation.x = Math.PI * 0.5;
    foot.scale.set(1.12, 1.0, 0.65);

    this._mesh(
      new THREE.BoxGeometry(0.19, 0.028, 0.3),
      this.m.bootSole,
      knee,
      `${side}BootSole`,
      [0, -0.585, 0.075],
    );

    return { hipPivot: hip, kneePivot: knee };
  }

  _makeArm(side, sign) {
    const arm = new THREE.Group();
    arm.name = `${side}Shoulder`;
    arm.position.set(sign * 0.34, 0.25, 0);
    this.torso.add(arm);

    this._capsule(
      arm,
      `${side}OilskinSleeve`,
      [0, 0, 0],
      [sign * 0.06, -0.32, 0.015],
      0.105,
      this.m.oilskin,
    );

    const elbow = new THREE.Group();
    elbow.name = `${side}Elbow`;
    elbow.position.set(sign * 0.06, -0.3, 0.015);
    arm.add(elbow);

    this._capsule(
      elbow,
      `${side}Forearm`,
      [0, 0, 0],
      [sign * 0.015, -0.27, 0.015],
      0.082,
      this.m.oilskin,
    );

    const hand = new THREE.Group();
    hand.name = `${side}Hand`;
    hand.position.set(sign * 0.015, -0.27, 0.015);
    elbow.add(hand);

    this._mesh(
      new THREE.SphereGeometry(0.072, 10, 8),
      this.m.skin,
      hand,
      `${side}HandMesh`,
    );
    // Capsule fingers + thumb visible around the fishing rod and held fish
    for (let i = 0; i < 3; i++) {
      this._capsule(
        hand,
        `${side}Finger${i}`,
        [sign * (i - 1) * 0.026, -0.022, 0.042],
        [sign * (i - 1) * 0.026, -0.072, 0.052],
        0.017,
        this.m.skin,
        7,
      );
    }
    this._capsule(
      hand,
      `${side}Thumb`,
      [-sign * 0.042, -0.01, 0.025],
      [-sign * 0.055, -0.048, 0.055],
      0.018,
      this.m.skin,
      7,
    );

    return { shoulder: arm, elbow, hand };
  }

  _buildFlexibleRod() {
    this.rodRoot = new THREE.Group();
    this.rodRoot.name = "FishingRod";
    this.rodRoot.position.set(0, -0.02, 0.045);
    this.rightArm.hand.add(this.rodRoot);

    // Cork/wood handle + dark oilskin/rubber foregrip + brass reel + spinning crank
    this._capsule(
      this.rodRoot,
      "RodButt",
      [0, -0.24, 0],
      [0, 0.12, 0],
      0.026,
      this.m.wood,
      8,
    );
    this._capsule(
      this.rodRoot,
      "RodForegrip",
      [0, 0.12, 0],
      [0, 0.38, 0],
      0.024,
      this.m.oilskinDark,
      8,
    );

    this.reelGroup = new THREE.Group();
    this.reelGroup.position.set(0, 0.16, 0.068);
    this.rodRoot.add(this.reelGroup);

    this._mesh(
      new THREE.CylinderGeometry(0.052, 0.052, 0.08, 12).rotateZ(Math.PI / 2),
      this.m.brass,
      this.reelGroup,
      "ReelBody",
    );
    this._mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.068, 12).rotateX(Math.PI / 2),
      this.m.metal,
      this.reelGroup,
      "ReelSpool",
      [0, 0.01, 0.035],
    );

    this.reelCrank = new THREE.Group();
    this.reelCrank.position.set(-0.05, 0, 0);
    this.reelGroup.add(this.reelCrank);
    this._mesh(
      new THREE.BoxGeometry(0.014, 0.095, 0.018),
      this.m.metal,
      this.reelCrank,
      "CrankArm",
      [-0.008, 0.035, 0],
    );
    this._mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.04, 8).rotateZ(Math.PI / 2),
      this.m.boot,
      this.reelCrank,
      "CrankKnob",
      [-0.024, 0.078, 0],
    );

    // 6-segment articulated rod shaft for smooth parabolic flex under load
    const ROD_SEGS = 6;
    const SEG_LEN = 0.44;
    this.rodSegments = [];
    let segParent = new THREE.Group();
    segParent.position.set(0, 0.38, 0);
    this.rodRoot.add(segParent);

    for (let i = 0; i < ROD_SEGS; i++) {
      const r0 = lerp(0.018, 0.005, i / ROD_SEGS);
      const r1 = lerp(0.018, 0.005, (i + 1) / ROD_SEGS);
      this._mesh(
        new THREE.CylinderGeometry(r1, r0, SEG_LEN + 0.012, 8),
        this.m.rodBlank,
        segParent,
        `RodSeg${i}`,
        [0, SEG_LEN * 0.5, 0],
      );
      const guideR = lerp(0.025, 0.009, i / (ROD_SEGS - 1));
      this._mesh(
        new THREE.TorusGeometry(guideR, 0.0032, 6, 10),
        this.m.metal,
        segParent,
        `Guide${i}`,
        [0, SEG_LEN - 0.02, r1 + guideR + 0.004],
      );
      this.rodSegments.push(segParent);
      const nextPivot = new THREE.Group();
      nextPivot.position.set(0, SEG_LEN, 0);
      segParent.add(nextPivot);
      segParent = nextPivot;
    }
    this.rodTipNode = segParent;
  }
}
