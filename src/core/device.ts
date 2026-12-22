/** Phones and tablets, i.e. devices steered by touch. Force with `?mobile=1` or `?mobile=0`. */
function detectMobile(): boolean {
  const forced = new URLSearchParams(window.location.search).get('mobile');
  if (forced !== null) return forced !== '0';
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  // iPadOS reports itself as a Mac, but no Mac has a multi-touch screen
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true;
  // Touch-only devices; laptops with a touch screen still have a mouse or trackpad
  return window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-hover: hover)').matches;
}

export const isMobile: boolean = detectMobile();
