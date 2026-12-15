// HooKs
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { scrollToPublicSection } from "../utils/publicSectionScroll";

// COMPONENTS
import Navbar from "../Components/Navbar";
import HeroSection from "../Components/HeroSection";
import AboutPlatform from "../Components/AboutPlatform";
import Courses from "../Components/Courses";
import BooksSection from "../Components/Books/BooksSection";
import StudentOpinions from "../Components/StudentOpinions";
import Footer from "../Components/Footer";

export default function Home() {

  const { hash } = useLocation();
  useEffect(() => {
    if (!hash || !scrollToPublicSection(hash, { behavior: "instant" })) return;
    // Async sections above the anchor can move it after the first render.
    // Stop correcting when the reader starts to navigate manually.
    const layout = document.getElementById("root");
    const observer = typeof ResizeObserver === "function" && layout
      ? new ResizeObserver(() => scrollToPublicSection(hash, { behavior: "instant" })) : null;
    if (observer) observer.observe(layout);
    const stop = () => observer?.disconnect();
    const timer = setTimeout(stop, 6000);
    for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) window.addEventListener(type, stop, { once: true });
    return () => {
      stop();
      clearTimeout(timer);
      for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) window.removeEventListener(type, stop);
    };
  }, [hash]);

  return (
    <div>
      <Navbar />
      <HeroSection />
      <AboutPlatform />
      <Courses />
      <BooksSection />
      <StudentOpinions />
      <Footer />
    </div>
  );
}
