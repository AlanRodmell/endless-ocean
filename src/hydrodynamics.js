// Normalized reduced-order hydrodynamics; units are acceleration before sample weighting.
// A dry hull point has zero force. Damping cannot create suction.
export function immersionForce(depth,draft,relativeVerticalVelocity){
  const r=Math.max(0,Math.min(2.6,depth/Math.max(0.01,draft)));
  const buoyancy=9.81*r;
  return buoyancy+(r>0?Math.max(-buoyancy,Math.min(12,relativeVerticalVelocity*2*Math.min(1,r))):0);
}
export function signedDrag(relativeVelocity,linear,quadratic){
  return relativeVelocity*(linear+quadratic*Math.abs(relativeVelocity));
}
