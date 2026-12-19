interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function initPwaControls(onToast: (msg: string) => void): void {
  const installBtn = document.getElementById('pwaInstallBtn') as HTMLButtonElement | null;
  const offlineBadge = document.getElementById('offlineBadge') as HTMLElement | null;
  const iosModal = document.getElementById('iosInstallModal') as HTMLElement | null;
  const closeIosBtn = document.getElementById('closeIosInstallBtn') as HTMLButtonElement | null;

  let deferredPrompt: BeforeInstallPromptEvent | null = null;

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  const syncInstallButton = () => {
    if (!installBtn) return;
    if (isStandalone) {
      installBtn.classList.add('hidden');
      return;
    }
    if (deferredPrompt || isIos) {
      installBtn.classList.remove('hidden');
      installBtn.classList.add('inline-flex');
    } else {
      installBtn.classList.add('hidden');
    }
  };

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    syncInstallButton();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installBtn?.classList.add('hidden');
    onToast('StubAtlas installed to home screen');
  });

  installBtn?.addEventListener('click', async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        deferredPrompt = null;
        installBtn.classList.add('hidden');
      }
    } else if (isIos && iosModal) {
      iosModal.classList.remove('hidden');
      iosModal.classList.add('flex');
    }
  });

  closeIosBtn?.addEventListener('click', () => {
    if (!iosModal) return;
    iosModal.classList.add('hidden');
    iosModal.classList.remove('flex');
  });

  const syncOnlineStatus = () => {
    if (!offlineBadge) return;
    if (navigator.onLine) {
      offlineBadge.classList.add('hidden');
    } else {
      offlineBadge.classList.remove('hidden');
      offlineBadge.classList.add('inline-flex');
    }
  };

  window.addEventListener('online', syncOnlineStatus);
  window.addEventListener('offline', syncOnlineStatus);

  syncInstallButton();
  syncOnlineStatus();
}
