import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

// Keep each history entry separate, including repeated visits to the same URL.
const scrollPositions = new Map<string, number>();
export function useHistoryScroll<T extends HTMLElement = HTMLElement>() {
  const ref = useRef<T>(null);
  const { key } = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    const main = ref.current!;
    const top = navigation === 'POP' ? scrollPositions.get(key) ?? 0 : 0;
    main.scrollTop = top;
    // Lists and evidence load asynchronously. Stop restoring once the user takes over.
    let observer: MutationObserver | undefined;
    const stop = () => observer?.disconnect();
    if (top > main.scrollTop && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        main.scrollTop = top;
        if (main.scrollTop >= top) stop();
      });
      observer.observe(main, { childList: true, subtree: true });
    }
    const interrupts = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    interrupts.forEach(name => main.addEventListener(name, stop));
    const remember = () => {
      scrollPositions.set(key, main.scrollTop);
      if (scrollPositions.size > 80) scrollPositions.delete(scrollPositions.keys().next().value!);
    };
    main.addEventListener('scroll', remember);
    return () => {
      main.removeEventListener('scroll', remember);
      stop();
      interrupts.forEach(name => main.removeEventListener(name, stop));
    };
  }, [key, navigation]);
  return ref;
}
