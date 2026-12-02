/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Comma-separated OAuth providers enabled in Supabase, e.g. "google,discord". */
  readonly VITE_AUTH_PROVIDERS?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv }
