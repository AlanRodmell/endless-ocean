import * as THREE from 'three';

/**
 * FishModels.js — ten procedural, game-ready starter fish for Three.js.
 * Fish face +X, with Y up. Dimensions are relative to body length.
 * API: createFish('cod'), createAllFish(), FISH_SPECIES.
 */

export const FISH_SPECIES = {
  cod:       { label:'Atlantic Cod', length:1.55, body:0x9b9a76, back:0x596b50, belly:0xd9d1b6, fin:0x77745b, tail:0x77745b, pattern:'spots', profile:0.36, tail:0.26, dorsal:3 },
  haddock:   { label:'Haddock', length:1.48, body:0xb5a68b, back:0x555b56, belly:0xe3d8c5, fin:0x555b56, tail:0x555b56, pattern:'spots', profile:0.31, tail:0.25, dorsal:3, mark:0x252d2a },
  mackerel:  { label:'Atlantic Mackerel', length:1.65, body:0x9cb7a6, back:0x174f58, belly:0xe0e2d5, fin:0x275d62, tail:0x24545b, pattern:'stripes', profile:0.24, tail:0.24, dorsal:2 },
  herring:   { label:'Atlantic Herring', length:1.55, body:0xb8c6c4, back:0x536d70, belly:0xe6e6dc, fin:0x738d8c, tail:0x718889, pattern:'shine', profile:0.22, tail:0.25, dorsal:1 },
  salmon:    { label:'Atlantic Salmon', length:1.62, body:0xb7a99a, back:0x425d5b, belly:0xe4d8ca, fin:0x667a70, tail:0x5d7169, pattern:'speckles', profile:0.30, tail:0.25, dorsal:2 },
  tuna:      { label:'Bluefin Tuna', length:1.85, body:0x7d9da4, back:0x17465c, belly:0xcbd5d1, fin:0x24576b, tail:0x17485e, pattern:'finlets', profile:0.25, tail:0.34, dorsal:2 },
  plaice:    { label:'European Plaice', length:1.35, body:0xb58b58, back:0x987044, belly:0xe4d7bd, fin:0x8a704c, tail:0x8a704c, pattern:'orange', profile:0.22, tail:0.20, flat:true, dorsal:1 },
  monkfish:  { label:'Monkfish', length:1.48, body:0x897b68, back:0x5d5147, belly:0xbeb09a, fin:0x75685a, tail:0x75685a, pattern:'mottled', profile:0.47, tail:0.19, broadHead:true, dorsal:2 },
  seabass:   { label:'European Sea Bass', length:1.52, body:0xaeb8b1, back:0x536b69, belly:0xe0ded0, fin:0x667e7a, tail:0x5c7773, pattern:'lateral', profile:0.29, tail:0.25, dorsal:2 },
  pollock:   { label:'Pollock', length:1.58, body:0x9b9d82, back:0x59664d, belly:0xd8d1b8, fin:0x68745b, tail:0x68745b, pattern:'mottled', profile:0.28, tail:0.27, dorsal:3 }
};

const mat = (color, roughness=0.68, metalness=0.04) => new THREE.MeshStandardMaterial({color, roughness, metalness});
function triangle(parent, points, material, double=true) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  g.setIndex([0,1,2]); g.computeVertexNormals();
  const m = material.clone(); if (double) m.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(g,m); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
}
function makeFin(parent, x, y, z, sx, sy, sz, color, flip=1) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0,0,0, sx,sy,sz, sx*0.28,sy*0.82,sz*0.4
  ],3));
  g.setIndex([0,1,2]); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g,new THREE.MeshStandardMaterial({color,roughness:0.8,side:THREE.DoubleSide}));
  mesh.position.set(x,y,z); mesh.castShadow=true; parent.add(mesh); return mesh;
}
function addPattern(group, cfg, L, bodyY, bodyZ) {
  const dark = mat(cfg.mark ?? cfg.back,0.9), light = mat(0xe3e4d7,0.55);
  if (cfg.pattern === 'spots' || cfg.pattern === 'speckles' || cfg.pattern === 'mottled' || cfg.pattern === 'orange') {
    const count = cfg.pattern==='orange' ? 18 : cfg.pattern==='speckles' ? 42 : 26;
    for(let i=0;i<count;i++) {
      const x = -L*0.36 + (i%9)*L*0.085;
      const y = (Math.floor(i/9)-1)*bodyY*0.48 + (Math.sin(i*8.1)*0.035);
      const z = bodyZ*Math.sqrt(Math.max(0.12,1-(x/(L*.52))**2))*0.91;
      const r = cfg.pattern==='orange' ? .025 : cfg.pattern==='speckles' ? .012 : .018+(i%3)*.006;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(r,7,5),cfg.pattern==='orange'?mat(0xd47b36):dark);
      dot.position.set(x,y,z); group.add(dot);
      const dot2=dot.clone(); dot2.position.z=-z; group.add(dot2);
    }
  }
  if (cfg.pattern==='stripes') {
    for(let i=0;i<9;i++) {
      const x=L*.28-i*L*.072;
      const pts=[]; for(let j=0;j<5;j++){const y=bodyY*.72-j*bodyY*.36; pts.push(new THREE.Vector3(x-j*.012,y,bodyZ*Math.sqrt(Math.max(.1,1-(x/(L*.52))**2))*.93));}
      const curve=new THREE.CatmullRomCurve3(pts); group.add(new THREE.Mesh(new THREE.TubeGeometry(curve,8,.009,4,false),dark));
      const back=curve.clone();
    }
  }
  if (cfg.pattern==='lateral' || cfg.pattern==='shine') {
    const line = new THREE.Mesh(new THREE.BoxGeometry(L*.72,.012,.012),light); line.position.set(-L*.02,0,bodyZ*.91); group.add(line);
    const other=line.clone(); other.position.z=-bodyZ*.91; group.add(other);
  }
  if (cfg.pattern==='finlets') {
    for(let i=0;i<6;i++) { const x=-L*.25-i*L*.065; makeFin(group,x,bodyY*.25,0,-.045,.08,0,cfg.fin); makeFin(group,x,-bodyY*.25,0,-.045,-.08,0,cfg.fin); }
  }
}

export function createFish(species='cod', options={}) {
  const key=String(species).toLowerCase(); const cfg=FISH_SPECIES[key];
  if(!cfg) throw new Error(`Unknown fish species: ${species}. Choose: ${Object.keys(FISH_SPECIES).join(', ')}`);
  const scale=options.scale ?? 1, L=cfg.length, H=cfg.profile, W=cfg.flat?H*.66:H*.48;
  const root=new THREE.Group(); root.name=`${key}-fish`;
  const bodyMat=mat(cfg.body,.48,.12), backMat=mat(cfg.back,.58,.08), bellyMat=mat(cfg.belly,.72,.02), finMat=mat(cfg.fin,.7,.06);
  const body=new THREE.Mesh(new THREE.SphereGeometry(1,32,20),bodyMat);
  body.scale.set(L*.5,H,W); body.castShadow=true; body.receiveShadow=true; root.add(body);
  // Darker dorsal wash gives the body a natural two-tone silhouette.
  const back=new THREE.Mesh(new THREE.SphereGeometry(1,24,14),backMat);
  back.scale.set(L*.455,H*.62,W*.96); back.position.y=H*.43; back.castShadow=true; root.add(back);
  const belly=new THREE.Mesh(new THREE.SphereGeometry(1,24,14),bellyMat);
  belly.scale.set(L*.39,H*.42,W*.94); belly.position.y=-H*.48; root.add(belly);
  const tailPivot=new THREE.Group(); tailPivot.position.x=-L*.47; root.add(tailPivot);
  triangle(tailPivot,[[0,0,0],[-L*cfg.tail,H*.68,0],[-L*cfg.tail*.94,-H*.66,0]],finMat);
  // Tail rays
  for(let i=-2;i<=2;i++) triangle(tailPivot,[[0,0,0],[-L*cfg.tail,H*(.17+i*.075),0],[-L*cfg.tail*.94,H*(.68+i*.025),0]],mat(cfg.body,.75));
  // Dorsal fins: separated on cod-like fish, single swept fin on streamlined species.
  const dorsalCount=cfg.dorsal;
  for(let i=0;i<dorsalCount;i++) {
    const x=L*(.28-i*(.22/Math.max(1,dorsalCount-1)));
    const finH=H*(i===0?.62:.43);
    triangle(root,[[x,H*.58,0],[x-L*.12,H*.58+finH,0],[x-L*.23,H*.58,0]],finMat);
  }
  // Anal fin and paired pectoral/pelvic fins.
  triangle(root,[[-L*.12,-H*.63,0],[-L*.29,-H*1.02,0],[-L*.36,-H*.6,0]],finMat);
  for(const side of [-1,1]) {
    makeFin(root,L*.03,-H*.05,side*W*.83,-L*.19,-H*.34,side*W*.7,cfg.fin);
    makeFin(root,-L*.19,-H*.48,side*W*.65,-L*.10,-H*.24,side*W*.4,cfg.fin);
  }
  // Eye sockets, glossy eyes and gill arcs on both sides.
  for(const side of [-1,1]) {
    const eyeSocket=new THREE.Mesh(new THREE.SphereGeometry(H*.105,14,10),mat(0x30332f));
    eyeSocket.position.set(L*.34,H*.13,side*W*.82); root.add(eyeSocket);
    const eye=new THREE.Mesh(new THREE.SphereGeometry(H*.068,14,10),mat(0x080d10,.18,.1));
    eye.position.set(L*.355,H*.14,side*W*.91); root.add(eye);
    const glint=new THREE.Mesh(new THREE.SphereGeometry(H*.021,8,6),mat(0xffffff,.12)); glint.position.set(L*.37,H*.17,side*W*.96); root.add(glint);
    const gill=new THREE.Mesh(new THREE.TorusGeometry(H*.27,.009,5,18,Math.PI*.8),mat(cfg.back));
    gill.position.set(L*.18,-H*.02,side*W*.91); gill.rotation.z=Math.PI*.42; gill.rotation.y=side*Math.PI/2; root.add(gill);
  }
  // Mouth: subtle dark line at the snout.
  const mouth=new THREE.Mesh(new THREE.BoxGeometry(H*.19,.014,.025),mat(0x51483d)); mouth.position.set(L*.475,-H*.12,0); mouth.rotation.z=-.22; root.add(mouth);
  if(cfg.mark) { const mark=new THREE.Mesh(new THREE.SphereGeometry(H*.09,12,8),mat(cfg.mark)); mark.position.set(L*.16,.02,W*.96); root.add(mark); }
  if(cfg.broadHead) {
    const lure=new THREE.Group(); lure.position.set(L*.24,H*.47,0); root.add(lure);
    const stalk=new THREE.Mesh(new THREE.CylinderGeometry(.009,.014,H*.32,6),finMat); stalk.position.y=H*.16; lure.add(stalk);
    const bulb=new THREE.Mesh(new THREE.SphereGeometry(H*.075,12,8),mat(0xc6b27b,.35)); bulb.position.y=H*.33; lure.add(bulb);
  }
  addPattern(root,cfg,L,H,W);
  root.scale.setScalar(scale);
  root.userData={species:key,label:cfg.label,tailPivot,swim:(time=0,intensity=1)=>{tailPivot.rotation.y=Math.sin(time*5)*.42*intensity; root.rotation.z=Math.sin(time*2.5)*.025*intensity;}};
  return root;
}

export function createAllFish(options={}) {
  const group=new THREE.Group(); group.name='Ten Fish Collection';
  Object.keys(FISH_SPECIES).forEach((name,i)=>{
    const fish=createFish(name,{scale:options.scale??1});
    fish.position.set((i%5)*2.4,0,Math.floor(i/5)*2.1);
    fish.rotation.y=(i%2?Math.PI:0);
    group.add(fish);
  });
  return group;
}
