import type { User } from '@supabase/supabase-js';
import { USERNAME_RE, authErrorBn, oauthProviders, supabase, usernameAvailable } from '../net/supabase';

type Mode = 'login' | 'signup' | 'verify';

const PROVIDER_NAMES: Record<string, string> = { google: 'Google দিয়ে চালিয়ে যান', discord: 'Discord দিয়ে চালিয়ে যান' };

/**
 * Bangla login / sign-up screen. Sign-up is confirmed with the 6-digit code from the email
 * (no need to come back from a browser link into the desktop app).
 */
export class AuthScreen {
  private el: HTMLDivElement;
  private mode: Mode = 'login';
  private email = '';
  private busy = false;
  private resolve!: (u: User) => void;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'auth-wrap';
    parent.appendChild(this.el);
  }

  /** Resolves once the player is signed in. */
  run(): Promise<User> {
    return new Promise((res) => {
      this.resolve = res;
      this.render();
    });
  }

  close() { this.el.remove(); }

  private done(u: User) {
    this.close();
    this.resolve(u);
  }

  private render(msg = '', ok = false) {
    const m = this.mode;
    const oauth = oauthProviders.length && m !== 'verify'
      ? `<div class="or"><span>অথবা</span></div>${oauthProviders.map((p) => `<button type="button" class="oauth ${p}" data-provider="${p}">${PROVIDER_NAMES[p]}</button>`).join('')}`
      : '';
    const tabs = m === 'verify' ? '' : `
      <div class="tabs">
        <button type="button" data-tab="login" class="${m === 'login' ? 'active' : ''}">লগইন</button>
        <button type="button" data-tab="signup" class="${m === 'signup' ? 'active' : ''}">নতুন অ্যাকাউন্ট</button>
      </div>`;
    let form = '';
    if (m === 'login') {
      form = `
        <label>ইমেইল<input name="email" type="email" autocomplete="email" required value="${escapeAttr(this.email)}"></label>
        <label>পাসওয়ার্ড<input name="password" type="password" autocomplete="current-password" required minlength="6"></label>
        <button type="submit" class="primary">লগইন করুন</button>`;
    } else if (m === 'signup') {
      form = `
        <label>চালকের নাম (ইউজারনেম)<input name="username" autocomplete="nickname" required maxlength="20" placeholder="যেমন: রহিম_ড্রাইভার"></label>
        <label>ইমেইল<input name="email" type="email" autocomplete="email" required value="${escapeAttr(this.email)}"></label>
        <label>পাসওয়ার্ড<input name="password" type="password" autocomplete="new-password" required minlength="8" placeholder="অন্তত ৮ অক্ষর"></label>
        <label>আবার পাসওয়ার্ড<input name="password2" type="password" autocomplete="new-password" required minlength="8"></label>
        <button type="submit" class="primary">অ্যাকাউন্ট খুলুন</button>`;
    } else {
      form = `
        <p class="info"><b>${escapeHtml(this.email)}</b> ঠিকানায় একটি ইমেইল পাঠানো হয়েছে। ইমেইলের ৬ সংখ্যার কোডটি এখানে লিখুন।</p>
        <label>যাচাই কোড<input name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="10" class="code"></label>
        <button type="submit" class="primary">যাচাই করুন</button>
        <div class="links">
          <button type="button" class="link" data-act="resend">নতুন কোড পাঠান</button>
          <button type="button" class="link" data-act="linked">ইমেইলের লিংকে ক্লিক করেছি → লগইন</button>
        </div>`;
    }
    this.el.innerHTML = `
      <form class="auth panel" novalidate>
        <div class="art-strip"></div>
        <h1>দেশী বাস সিম</h1>
        <p class="lead">${m === 'verify' ? 'ইমেইল যাচাই' : 'ঢাকার রাস্তায় নামতে লগইন করুন'}</p>
        ${tabs}
        ${form}
        <div class="msg ${ok ? 'ok' : ''}">${escapeHtml(msg)}</div>
        ${oauth}
      </form>`;

    const formEl = this.el.querySelector('form')!;
    formEl.addEventListener('submit', (e) => { e.preventDefault(); void this.submit(new FormData(formEl)); });
    this.el.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => { this.captureEmail(formEl); this.mode = b.dataset.tab as Mode; this.render(); }));
    this.el.querySelectorAll<HTMLButtonElement>('[data-provider]').forEach((b) =>
      b.addEventListener('click', () => void this.oauth(b.dataset.provider as 'google' | 'discord')));
    this.el.querySelector('[data-act="resend"]')?.addEventListener('click', () => void this.resend());
    this.el.querySelector('[data-act="linked"]')?.addEventListener('click', () => { this.mode = 'login'; this.render('যাচাই হলে এখন লগইন করুন।', true); });
    const inputs = [...formEl.querySelectorAll<HTMLInputElement>('input')];
    (inputs.find((i) => !i.value) ?? inputs[0])?.focus();
  }

  private captureEmail(form: HTMLFormElement) {
    const v = (form.querySelector('input[name="email"]') as HTMLInputElement | null)?.value;
    if (v) this.email = v.trim();
  }

  private setBusy(b: boolean) {
    this.busy = b;
    this.el.querySelectorAll('button, input').forEach((x) => ((x as HTMLButtonElement).disabled = b));
    const primary = this.el.querySelector('.primary');
    primary?.classList.toggle('busy', b);
  }

  private showMsg(msg: string, ok = false) {
    const el = this.el.querySelector('.msg');
    if (el) { el.textContent = msg; el.classList.toggle('ok', ok); }
  }

  private async submit(fd: FormData) {
    if (this.busy || !supabase) return;
    const get = (k: string) => String(fd.get(k) ?? '').trim();
    this.setBusy(true);
    try {
      if (this.mode === 'login') {
        this.email = get('email');
        const { data, error } = await supabase.auth.signInWithPassword({ email: this.email, password: String(fd.get('password') ?? '') });
        if (error) {
          if (error.code === 'email_not_confirmed') { this.mode = 'verify'; this.render('ইমেইল যাচাই বাকি আছে। কোডটি লিখুন বা নতুন কোড চান।'); return; }
          return this.showMsg(authErrorBn(error));
        }
        if (data.user) this.done(data.user);
      } else if (this.mode === 'signup') {
        const username = get('username');
        const password = String(fd.get('password') ?? '');
        this.email = get('email');
        if (!USERNAME_RE.test(username)) return this.showMsg('নাম ৩–২০ অক্ষরের হতে হবে — শুধু অক্ষর, সংখ্যা বা _ (ফাঁকা জায়গা নয়)।');
        if (!/^\S+@\S+\.\S+$/.test(this.email)) return this.showMsg('ইমেইল ঠিকানাটি সঠিক নয়।');
        if (password.length < 8) return this.showMsg('পাসওয়ার্ড অন্তত ৮ অক্ষরের হতে হবে।');
        if (password !== String(fd.get('password2') ?? '')) return this.showMsg('দুটি পাসওয়ার্ড মেলেনি।');
        if ((await usernameAvailable(username)) === false) return this.showMsg('এই নামটি অন্য কেউ নিয়ে নিয়েছে — অন্য নাম দিন।');
        const { data, error } = await supabase.auth.signUp({ email: this.email, password, options: { data: { username } } });
        if (error) return this.showMsg(authErrorBn(error));
        // Supabase hides "already registered" by returning a user without identities.
        if (data.user && data.user.identities?.length === 0) return this.showMsg(authErrorBn({ code: 'user_already_exists' }));
        if (data.session && data.user) return this.done(data.user);
        this.mode = 'verify';
        this.render();
      } else {
        const { data, error } = await supabase.auth.verifyOtp({ email: this.email, token: get('code'), type: 'signup' });
        if (error) return this.showMsg(authErrorBn(error));
        if (data.user) this.done(data.user);
      }
    } catch (e) {
      this.showMsg(authErrorBn(e as Error));
    } finally {
      if (this.el.isConnected) this.setBusy(false);
    }
  }

  private async resend() {
    if (!supabase || this.busy) return;
    this.setBusy(true);
    const { error } = await supabase.auth.resend({ type: 'signup', email: this.email });
    this.setBusy(false);
    this.showMsg(error ? authErrorBn(error) : 'নতুন কোড পাঠানো হয়েছে।', !error);
  }

  private async oauth(provider: 'google' | 'discord') {
    if (!supabase) return;
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin } });
    if (error) this.showMsg(authErrorBn(error));
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
const escapeAttr = escapeHtml;
