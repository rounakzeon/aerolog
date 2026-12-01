/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The app's Google OAuth Web client ID, set by whoever deploys AeroLog (not by users). */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
