import { useCallback, useEffect, useRef, useState } from 'react';

export interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}

export interface DocumentPictureInPicture {
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
  readonly window?: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPicture;
  }
}

export interface UseDocumentPiPResult {
  isSupported: boolean;
  isOpen: boolean;
  container: HTMLElement | null;
  pipWindow: Window | null;
  openPiP: (opts?: { width?: number; height?: number }) => Promise<void>;
  closePiP: () => void;
  togglePiP: (opts?: { width?: number; height?: number }) => Promise<void>;
  syncTheme: () => void;
}

const DEFAULT_PIP_WIDTH = 364;
const DEFAULT_PIP_HEIGHT = 116;

function isDocumentPiPSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.documentPictureInPicture?.requestWindow === 'function'
  );
}

function copyThemeVariablesAndBodyStyles(targetDoc: Document): void {
  const sourceRoot = document.documentElement;
  const targetRoot = targetDoc.documentElement;

  targetRoot.style.setProperty('color-scheme', 'only light');
  targetRoot.style.height = '100%';
  targetRoot.style.backgroundColor = 'transparent';
  targetRoot.className = sourceRoot.className;
  if (sourceRoot.dataset.skyDark) {
    targetRoot.dataset.skyDark = sourceRoot.dataset.skyDark;
  } else {
    delete targetRoot.dataset.skyDark;
  }

  for (let i = 0; i < sourceRoot.style.length; i += 1) {
    const prop = sourceRoot.style[i];
    if (prop && prop.startsWith('--')) {
      const value = sourceRoot.style.getPropertyValue(prop);
      if (value) {
        targetRoot.style.setProperty(prop, value);
      }
    }
  }

  const sourceRootStyle = sourceRoot.style;
  const computedRootStyle = window.getComputedStyle(sourceRoot);
  const sourceBodyStyle = document.body.style;
  const computedBodyStyle = window.getComputedStyle(document.body);
  const targetBodyStyle = targetDoc.body.style;
  const bgImage =
    (sourceRootStyle.backgroundImage && sourceRootStyle.backgroundImage !== 'none'
      ? sourceRootStyle.backgroundImage
      : '') ||
    (sourceBodyStyle.backgroundImage && sourceBodyStyle.backgroundImage !== 'none'
      ? sourceBodyStyle.backgroundImage
      : '') ||
    computedRootStyle.backgroundImage ||
    computedBodyStyle.backgroundImage;
  const bgColor =
    (sourceRootStyle.backgroundColor &&
    sourceRootStyle.backgroundColor !== 'transparent'
      ? sourceRootStyle.backgroundColor
      : '') ||
    computedRootStyle.backgroundColor ||
    sourceBodyStyle.backgroundColor ||
    computedBodyStyle.backgroundColor;

  targetBodyStyle.margin = '0';
  targetBodyStyle.padding = '0';
  targetBodyStyle.overflow = 'hidden';
  targetBodyStyle.width = '100%';
  targetBodyStyle.height = '100%';
  targetBodyStyle.minHeight = '100%';
  targetBodyStyle.backgroundImage = bgImage;
  targetBodyStyle.backgroundRepeat =
    sourceRootStyle.backgroundRepeat ||
    sourceBodyStyle.backgroundRepeat ||
    computedRootStyle.backgroundRepeat ||
    'repeat';
  targetBodyStyle.backgroundSize =
    sourceRootStyle.backgroundSize ||
    sourceBodyStyle.backgroundSize ||
    computedRootStyle.backgroundSize;
  targetBodyStyle.backgroundPosition = '0 0';
  targetBodyStyle.backgroundColor = bgColor;
  targetBodyStyle.color = sourceBodyStyle.color || computedBodyStyle.color;
}

function copyStylesToDocument(targetDoc: Document): void {
  const head = targetDoc.head;

  const charsetMeta = targetDoc.createElement('meta');
  charsetMeta.setAttribute('charset', 'UTF-8');
  head.appendChild(charsetMeta);

  const colorSchemeMeta = targetDoc.createElement('meta');
  colorSchemeMeta.name = 'color-scheme';
  colorSchemeMeta.content = 'light only';
  head.appendChild(colorSchemeMeta);

  const titleEl = targetDoc.createElement('title');
  titleEl.textContent = 'Sone';
  head.appendChild(titleEl);

  // Copy preconnect & external stylesheets (Google Fonts, etc.)
  const seenHrefs = new Set<string>();
  const linkElements = document.head.querySelectorAll(
    'link[rel="preconnect"], link[rel="stylesheet"]',
  );
  linkElements.forEach((linkNode) => {
    const link = linkNode as HTMLLinkElement;
    if (link.rel === 'stylesheet' && link.href) {
      seenHrefs.add(link.href);
    }
    const clone = targetDoc.createElement('link');
    clone.rel = link.rel;
    if (link.href) {
      clone.href = link.href;
    }
    if (link.crossOrigin) {
      clone.crossOrigin = link.crossOrigin;
    }
    if (link.media) {
      clone.media = link.media;
    }
    head.appendChild(clone);
  });

  // Copy all accessible same-origin CSS rules into inline <style> blocks
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules || rules.length === 0) {
        continue;
      }
      const cssText = Array.from(rules)
        .map((rule) => rule.cssText)
        .join('\n');
      const styleEl = targetDoc.createElement('style');
      styleEl.textContent = cssText;
      head.appendChild(styleEl);
    } catch {
      // Cross-origin stylesheet (e.g. Google Fonts): ensure link fallback exists
      if (sheet.href && !seenHrefs.has(sheet.href)) {
        seenHrefs.add(sheet.href);
        const link = targetDoc.createElement('link');
        link.rel = 'stylesheet';
        link.href = sheet.href;
        head.appendChild(link);
      }
    }
  }

  // Clone Sone SVG capillary filter defs (#ink-bleed, #ink-rule) if present in main DOM
  const inkBleed = document.getElementById('ink-bleed');
  const ownerSvg = inkBleed?.closest('svg');
  if (ownerSvg) {
    const clonedSvg = targetDoc.importNode(ownerSvg, true);
    clonedSvg.setAttribute('aria-hidden', 'true');
    targetDoc.body.appendChild(clonedSvg);
  }
}

export function useDocumentPiP(): UseDocumentPiPResult {
  const isSupported = isDocumentPiPSupported();
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);

  const pipWindowRef = useRef<Window | null>(null);
  const pageHideHandlerRef = useRef<(() => void) | null>(null);
  const openingRef = useRef<boolean>(false);

  const clearPiPState = useCallback(() => {
    const win = pipWindowRef.current;
    const handler = pageHideHandlerRef.current;
    if (win && handler) {
      try {
        win.removeEventListener('pagehide', handler);
      } catch {
        // Ignore cross-window teardown errors.
      }
    }
    pipWindowRef.current = null;
    pageHideHandlerRef.current = null;
    setPipWindow(null);
    setContainer(null);
  }, []);

  const syncTheme = useCallback(() => {
    const win = pipWindowRef.current;
    if (!win || win.closed) {
      return;
    }
    try {
      copyThemeVariablesAndBodyStyles(win.document);
    } catch {
      // Ignore if PiP window is mid-teardown.
    }
  }, []);

  const closePiP = useCallback(() => {
    const win = pipWindowRef.current;
    clearPiPState();
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // Ignore close errors.
      }
    }
  }, [clearPiPState]);

  const openPiP = useCallback(
    async (opts?: { width?: number; height?: number }) => {
      if (!isDocumentPiPSupported() || openingRef.current) {
        return;
      }

      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.focus();
        return;
      }

      openingRef.current = true;
      try {
        const api = window.documentPictureInPicture;
        if (!api) {
          return;
        }
        const win = await api.requestWindow({
          width: opts?.width ?? DEFAULT_PIP_WIDTH,
          height: opts?.height ?? DEFAULT_PIP_HEIGHT,
        });

        copyStylesToDocument(win.document);
        copyThemeVariablesAndBodyStyles(win.document);

        const root = win.document.createElement('div');
        root.id = 'sone-pip-root';
        root.style.width = '100%';
        root.style.height = '100%';
        root.style.backgroundColor = 'transparent';
        win.document.body.appendChild(root);

        const handlePageHide = () => {
          clearPiPState();
        };

        pipWindowRef.current = win;
        pageHideHandlerRef.current = handlePageHide;
        win.addEventListener('pagehide', handlePageHide);

        setPipWindow(win);
        setContainer(root);
      } catch {
        clearPiPState();
      } finally {
        openingRef.current = false;
      }
    },
    [clearPiPState],
  );

  const togglePiP = useCallback(
    async (opts?: { width?: number; height?: number }) => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        closePiP();
      } else {
        await openPiP(opts);
      }
    },
    [closePiP, openPiP],
  );

  useEffect(() => {
    const onTileUpdated = () => {
      syncTheme();
    };
    window.addEventListener('sone:cotton-tile-updated', onTileUpdated);
    return () => {
      window.removeEventListener('sone:cotton-tile-updated', onTileUpdated);
    };
  }, [syncTheme]);

  useEffect(() => {
    return () => {
      const win = pipWindowRef.current;
      const handler = pageHideHandlerRef.current;
      if (win && handler) {
        try {
          win.removeEventListener('pagehide', handler);
        } catch {
          // Ignore teardown errors.
        }
      }
      if (win && !win.closed) {
        try {
          win.close();
        } catch {
          // Ignore close errors.
        }
      }
      pipWindowRef.current = null;
      pageHideHandlerRef.current = null;
    };
  }, []);

  return {
    isSupported,
    isOpen: pipWindow !== null && !pipWindow.closed,
    container,
    pipWindow,
    openPiP,
    closePiP,
    togglePiP,
    syncTheme,
  };
}
