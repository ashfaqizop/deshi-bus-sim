import '@fontsource/baloo-da-2/bengali-600.css';
import '@fontsource/baloo-da-2/bengali-800.css';
import '@fontsource/baloo-da-2/latin-800.css';
import '@fontsource/noto-sans-bengali/bengali-400.css';
import '@fontsource/noto-sans-bengali/bengali-600.css';
import '@fontsource/noto-sans-bengali/bengali-700.css';
import '@fontsource/noto-sans-bengali/latin-400.css';
import '@fontsource/noto-serif-bengali/bengali-700.css';
import './style.css';
import type { User } from '@supabase/supabase-js';
import { Game } from './game/Game';
import { AuthScreen } from './ui/AuthScreen';
import { showMenu } from './ui/Menu';
import { fetchProfile, supabase, type Profile } from './net/supabase';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
ui.innerHTML = '<div class="help-wrap"><div class="help panel" style="text-align:center;padding:30px"><h1>দেশী বাস সিম</h1><p>লোড হচ্ছে…</p></div></div>';

async function signIn(): Promise<User | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  if (data.session?.user) return data.session.user;
  return new AuthScreen(document.body).run();
}

async function boot() {
  const game = await Game.create(canvas, ui);
  // Dev-only map QA mode (tools/mapqa-shots.mjs): no login/menu/HUD, exposes window.__qa.
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('qa')) {
    ui.style.display = 'none';
    await game.loadWorld('city', undefined, false);
    (window as unknown as { __qa: unknown }).__qa = { goto: (x: number, z: number, view: 'top' | 'street' | 'deck', yaw?: number) => game.qaGoto(x, z, view, yaw) };
    return;
  }
  // Start loading Dhaka right away: it becomes the backdrop of the login screen.
  const cityReady = game.loadWorld('city', 'farmgate', false);
  if (supabase) {
    game.inputCaptured = true;
    const user = await signIn();
    game.inputCaptured = false;
    if (user) {
      let profile: Profile | null = await fetchProfile(user.id);
      // Profile table not reachable: fall back to sign-up metadata so play is not blocked.
      profile ??= { id: user.id, username: String(user.user_metadata?.username ?? user.email?.split('@')[0] ?? 'চালক'), money: 0, xp: 0, level: 1 };
      game.setProfile(profile, async () => {
        await supabase!.auth.signOut();
        location.reload();
      });
      game.toast(`স্বাগতম, ${profile.username}!`, 3);
    }
  } else {
    game.toast('অফলাইন মোড — সার্ভার কনফিগারেশন নেই', 4);
  }
  await cityReady;
  const choice = await showMenu({ cityName: game.cityName, spawns: game.citySpawns });
  await game.loadWorld(choice.world, choice.spawn);
  game.showHelp();
}

boot().catch((err) => {
  console.error(err);
  ui.innerHTML = `<div class="help-wrap"><div class="help panel" style="padding:30px"><h1>সমস্যা হয়েছে</h1><pre>${String(err)}</pre></div></div>`;
});
