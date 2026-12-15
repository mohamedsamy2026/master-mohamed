export const SITE_ORIGIN = "https://master-mohamed.vercel.app";
const platform = "الغازي في التاريخ";
const homeDescription = "منصة الغازي في التاريخ لدراسة التاريخ ومتابعة الكورسات والدروس والاختبارات.";

export function metadataForRoute(pathname) {
  if (pathname === "/") return { title: platform, description: homeDescription, canonical: SITE_ORIGIN + "/" };
  if (/^\/books\/?$/.test(pathname)) {
    return { title: `الكتب التعليمية | ${platform}`, description: "تصفّح كتب التاريخ التعليمية حسب الصف الدراسي.",
      canonical: SITE_ORIGIN + "/books" };
  }
  return { title: platform, description: "", canonical: null };
}

export function metadataForCourse(courseId, course) {
  if (!course?.id || String(course.id) !== courseId) return null;
  return {
    title: `${course.title} | ${platform}`,
    description: (String(course.description || "").replace(/\s+/g, " ").trim() || homeDescription).slice(0, 160),
    canonical: SITE_ORIGIN + "/courses/" + encodeURIComponent(courseId),
  };
}

function upsert(selector, tag, properties) {
  const existing = document.head.querySelector(selector);
  const meta = existing ?? document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) meta.setAttribute(key, value);
  if (!existing) document.head.append(meta);
}

export function setRouteMetadata({ title, description, canonical }) {
  document.title = title;
  upsert('meta[name="description"]', 'meta', { name: "description", content: description });
  upsert('meta[name="robots"]', 'meta', { name: "robots", content: canonical ? "index,follow" : "noindex,follow" });
  upsert('meta[property="og:title"]', 'meta', { property: "og:title", content: title });
  upsert('meta[property="og:description"]', 'meta', { property: "og:description", content: description });
  if (canonical) {
    upsert('link[rel="canonical"]', 'link', { rel: "canonical", href: canonical });
    upsert('meta[property="og:url"]', 'meta', { property: "og:url", content: canonical });
    upsert('meta[property="og:image"]', 'meta', { property: "og:image", content: SITE_ORIGIN + "/Imgs-websit/favacon.png" });
  } else {
    for (const key of ['link[rel="canonical"]', 'meta[property="og:url"]', 'meta[property="og:image"]']) {
      document.head.querySelector(key)?.remove();
    }
  }
}
