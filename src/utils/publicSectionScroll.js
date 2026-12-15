/** Keep public-page anchors below the fixed navbar, including during async section loads. */
export const PUBLIC_SECTION_LAYOUT_EVENT = 'alghazi:public-section-layout';
export const PUBLIC_SECTION_NAV_EVENT = 'alghazi:public-section-navigation';

export function scrollToPublicSection(href, { behavior = 'smooth', updateHash = false } = {}) {
  if (!/^#[a-zA-Z][a-zA-Z0-9_-]*$/.test(href)) return false;
  const section = document.getElementById(href.slice(1));
  if (!section) return false;

  if (updateHash && window.location.hash !== href) {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${href}`);
  }

  // Measure the *closed* navbar row, not the expanding mobile menu.
  const navRow = document.querySelector('[data-public-navbar-row]');
  const navHeight = navRow?.getBoundingClientRect().height || 88;
  const targetTop = window.scrollY + section.getBoundingClientRect().top - navHeight - 20;
  window.scrollTo({ top: Math.max(0, targetTop), behavior });
  if (updateHash) window.dispatchEvent(new Event(PUBLIC_SECTION_NAV_EVENT));
  return true;
}

export function notifyPublicSectionLayoutChanged() {
  window.dispatchEvent(new Event(PUBLIC_SECTION_LAYOUT_EVENT));
}
