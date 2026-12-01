// Deterministic bathymetry in metres; independent of rendering and chunk order.
export function hash(x,z,seed=42){let n=Math.imul(x|0,374761393)^Math.imul(z|0,668265263)^Math.imul(seed|0,1274126177);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296;}
const mix=(a,b,t)=>a+(b-a)*t;
export function noise(x,z,seed){const i=Math.floor(x),j=Math.floor(z);let u=x-i,v=z-j;u=u*u*(3-2*u);v=v*v*(3-2*v);return mix(mix(hash(i,j,seed),hash(i+1,j,seed),u),mix(hash(i,j+1,seed),hash(i+1,j+1,seed),u),v);}
export function floorHeight(x,z,seed=42){const n=noise(x/900,z/900,seed),r=noise(x/240,z/240,seed+1),d=noise(x/55,z/55,seed+2);const trench=Math.pow(1-Math.abs(2*noise(x/1600,z/1600,seed+3)-1),12);const shelf=Math.exp(-(x*x+z*z)/180000);const deep=Math.max(45,180+1100*n*n+180*r+55*d+1800*trench-1000*shelf);const radius=Math.hypot(x,z),blend=Math.min(1,Math.max(0,(radius-65)/190)),t=blend*blend*(3-2*blend);const reef=12+22*noise(x/42,z/42,seed+31)+9*noise(x/15,z/15,seed+32)-15*Math.exp(-((x-16)**2+(z+24)**2)/240);// Layered, faulted coastal bedrock with eroded gullies and sediment basins.
 const u=x*.86+z*.51,v=-x*.51+z*.86;
 const warp=8*(noise(x/29,z/29,seed+51)-.5);
 const ridge=Math.pow(.5+.5*Math.cos((u+warp)/6),2);
 const strata=3.5*Math.tanh(1.6*Math.sin((v+warp*.5)/8));
 const gully=9*Math.pow(1-Math.abs(2*noise(u/38,v/13,seed+52)-1),5);
 const fracture=2.2*Math.pow(1-Math.abs(2*noise(u/8,v/19,seed+53)-1),7);
 const relief=reef-13*ridge+strata+gully+fracture+2*(noise(x/5,z/5,seed+54)-.5);
 // Rounded erosion at metre scale, fading smoothly into deep bathymetry.
 const erosion=(noise(u/3.8,v/8.5,seed+61)-.5)*1.5;
 const pockets=Math.pow(noise(x/2.8,z/2.8,seed+62),3)*.8;
 const sediment=(noise(x/7,z/7,seed+63)-.5)*.8;
 return -mix(Math.max(5,relief+erosion+pockets+sediment),deep,t);}
export function zone(depth){return depth<200?'Sunlight':depth<1000?'Twilight':depth<4000?'Midnight':depth<6000?'Abyssal':'Hadal';}
export function discovery(cx,cz,seed=42){if(hash(cx,cz,seed+8)>.48)return null;const x=(cx+.2+.6*hash(cx,cz,seed+9))*256,z=(cz+.2+.6*hash(cx,cz,seed+10))*256;return {id:cx+':'+cz,x,z,y:floorHeight(x,z,seed)+3,type:['Mineral spires','Cold seep','Bioluminescent colony'][Math.floor(hash(cx,cz,seed+11)*3)]};}

export function habitat(x,z,seed=42){
 const depth=-floorHeight(x,z,seed),wet=noise(x/350,z/350,seed+18),heat=noise(x/600,z/600,seed+19);
 if(depth<90)return wet>.45?'Kelp forest':'Rocky shelf';
 if(depth<250)return 'Continental slope';
 if(depth>1300&&heat>.62)return 'Hydrothermal field';
 if(depth>1800)return 'Deep trench';
 return wet>.55?'Rocky ridge':'Sediment plain';
}
export function habitatObjects(cx,cz,seed=42){
 const result=[];
 for(let i=0;i<100;i++){const x=(cx+hash(cx*103+i,cz,seed+41))*256,z=(cz+hash(cx,cz*103+i,seed+42))*256;if(Math.hypot(x,z)>110)continue;const v=hash(cx*103+i,cz,seed+43);result.push({x,z,y:floorHeight(x,z,seed),type:noise(x/20,z/20,seed+44)>.48?'kelp':'rock',scale:.5+v*1.5});}
 for(let i=0;i<24;i++){const x=(cx+hash(cx*31+i,cz,seed+20))*256,z=(cz+hash(cx,cz*31+i,seed+21))*256,h=habitat(x,z,seed),v=hash(cx*31+i,cz,seed+22);
 const type=h==='Kelp forest'?'kelp':h==='Hydrothermal field'?'vent':h==='Deep trench'?'glow':v>.75?'rock':null;
 if(type)result.push({x,z,y:floorHeight(x,z,seed),type,scale:.6+v*1.8});
 }return result;
}
