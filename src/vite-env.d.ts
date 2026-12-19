/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The app's Google OAuth Web client ID, set by whoever deploys StubAtlas (not by users). */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** "off" stops offering Gmail through that client; people use their own Google key instead. */
  readonly VITE_SHARED_GMAIL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
