import type * as THREE from 'three';

/** Distance from the chase camera to the player, in metres; 0 switches the fade off (free camera) */
export const chaseReach = { value: 0 };

/** Dithers a material away inside the line of sight between the chase camera and the player */
export function fadeBeforePlayer(sh: THREE.WebGLProgramParametersWithUniforms): void {
  sh.uniforms.uChaseReach = chaseReach;
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uChaseReach;')
    .replace('#include <alphatest_fragment>', `if (uChaseReach > 0.0 && vViewPosition.z < uChaseReach) {
  float fz = vViewPosition.z, fa = length(vViewPosition.xy) / max(fz, 0.1);
  float hide = max(1.0 - smoothstep(0.30, 0.58, fa), 1.0 - smoothstep(2.0, 4.5, fz)) * (1.0 - smoothstep(uChaseReach - 1.6, uChaseReach - 0.4, fz));
  if (hide * 1.02 > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
}
#include <alphatest_fragment>`);
}
