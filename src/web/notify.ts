import { useEffect, useRef } from "react";
import { personToken, type BoardView, type TaskRow } from "../shared/contract.ts";
import { api, known } from "./api.ts";
import { asks, onList } from "./words.ts";

const PREF = "wb:notify";
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="14" fill="#8fb6e3"/><circle cx="15.3" cy="16.5" r="7.2" fill="#1c1917"/><rect x="25.5" y="9.75" width="13.5" height="13.5" rx="1" fill="#1c1917"/><path d="M12.6 30L18.6 38.4L24 31.8L29.4 38.4L35.4 30" fill="none" stroke="#1c1917" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>DOT</svg>`;
const DOT = '<circle cx="39" cy="9" r="9" fill="#fffefa"/><circle cx="39" cy="9" r="7" fill="#d4570f"/>';

export function needing(view: BoardView): TaskRow[] {
  return view.tasks.filter((task) => asks(view, task) && onList(task));
}

export const notifyOn = () => {
  try {
    return localStorage.getItem(PREF) === "on" && "Notification" in window && Notification.permission === "granted";
  } catch {
    return false;
  }
};

export const notifyAsked = () => {
  try {
    return localStorage.getItem(PREF) !== null || !("Notification" in window) || Notification.permission !== "default";
  } catch {
    return true;
  }
};

export async function askToNotify(): Promise<boolean> {
  const answer = "Notification" in window ? await Notification.requestPermission() : "denied";
  try {
    localStorage.setItem(PREF, answer === "granted" ? "on" : "off");
  } catch {
    return answer === "granted";
  }
  return answer === "granted";
}

// WHY: the address a board was given for this device, so a browser that changes it sends the new one on the next visit
const pushedTo = (board: string) => {
  try {
    return localStorage.getItem(`wb:push:${board}`);
  } catch {
    return null;
  }
};

const fromBase64url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/") + "===".slice((text.length + 3) % 4)), (char) => char.charCodeAt(0));

const pushedAt = (board: string, endpoint: string) => {
  try {
    localStorage.setItem(`wb:push:${board}`, endpoint);
  } catch {
    return;
  }
};

// WHY: with notifications on, this device also asks the board to push what needs this person, so it reaches them with no tab open; each board is asked once per device
export async function subscribePush(board: string, send: (subscription: PushSubscriptionJSON) => Promise<unknown>): Promise<void> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || Notification.permission !== "granted") return;
  await navigator.serviceWorker.register("/sw.js");
  // WHY: a worker that was just registered isn't active yet, and subscribing before it is fails until a reload
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  // WHY: an address about to run out is swapped for a new one while a board is open, rather than going quiet with none open
  if (subscription?.expirationTime && subscription.expirationTime < Date.now() + 86_400_000) {
    await subscription.unsubscribe().catch(() => undefined);
    subscription = null;
  }
  if (!subscription) {
    const { key } = (await fetch("/api/v1/push/key").then((response) => response.json())) as { key: string | null };
    if (!key) return;
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64url(key) });
  }
  const { endpoint } = subscription;
  const json = subscription.toJSON();
  if (pushedTo(board) !== endpoint && (await send(json))) pushedAt(board, endpoint);
  // WHY: the address belongs to the device, not the board, so when it changed, every other board here that had notifications on gets the new one now, not only when it is next opened
  for (const other of known()) {
    const was = pushedTo(other.id);
    if (other.id === board || !was || was === endpoint) continue;
    if (await api("POST", "/push", { subscription: json }, personToken(other.id, other.secret)).then(() => true, () => false)) pushedAt(other.id, endpoint);
  }
  await forWorker(known().filter((one) => pushedTo(one.id)).map((one) => ({ id: one.id, token: personToken(one.id, one.secret) })));
}

// WHY: the push service can change this device's address while no board is open, and the service worker can't read localStorage, so the boards that had notifications on, with this person's token for each, are kept where it can tell them the new address itself. They are kept no wider than the links already on this device
function forWorker(boards: { id: string; token: string }[]): Promise<void> {
  return new Promise((done) => {
    try {
      const open = indexedDB.open("whiteboard", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("push", { keyPath: "id" });
      open.onerror = () => done();
      open.onsuccess = () => {
        const db = open.result;
        const write = db.transaction("push", "readwrite");
        const store = write.objectStore("push");
        store.clear();
        for (const board of boards) store.put(board);
        write.oncomplete = write.onerror = write.onabort = () => {
          db.close();
          done();
        };
      };
    } catch {
      done();
    }
  });
}

// WHY: turning notifications off ends this device's subscription, so the push service refuses the board's pushes and nothing more arrives here
export async function turnOff(): Promise<void> {
  notNow();
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith("wb:push:")) localStorage.removeItem(key);
  } catch {
    // a device that keeps nothing has nothing to clear
  }
  await forWorker([]);
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
}

export function notNow() {
  try {
    localStorage.setItem(PREF, "off");
  } catch {
    return;
  }
}

function setIcon(dot: boolean) {
  let link = document.querySelector<HTMLLinkElement>("link[rel=icon][data-live]");
  if (!dot) {
    link?.remove();
    return;
  }
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/svg+xml";
    link.dataset.live = "1";
    document.head.appendChild(link);
  }
  link.href = `data:image/svg+xml,${encodeURIComponent(ICON.replace("DOT", DOT))}`;
}

// WHY: agents work while people are elsewhere, so what needs a person shows in the tab's title and icon, and as a notification for those who turned them on
export function useAttention(view: BoardView | null) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!view) return;
    const needs = needing(view);
    const joins = view.me.role === "view" ? 0 : view.members.filter((member) => member.status === "pending").length;
    const count = needs.length + joins;
    document.title = `${count ? `(${count}) ` : ""}${view.title} · Whiteboard`;
    setIcon(count > 0);
    const keys = new Set([...needs.map((task) => `${task.id}:${task.need}:${task.version ?? 0}`), ...view.members.filter((member) => member.status === "pending").map((member) => `join:${member.id}`)]);
    const before = seen.current;
    seen.current = keys;
    if (!before || !document.hidden || !notifyOn() || pushedTo(view.id)) return;
    const fresh = [...keys].filter((key) => !before.has(key));
    if (!fresh.length) return;
    const first = fresh[0]!;
    const task = needs.find((one) => first.startsWith(`${one.id}:`));
    const member = view.members.find((one) => first === `join:${one.id}`);
    const body = task ? `${task.need === "answer" ? "Needs your answer" : task.need === "ok" ? "Needs your confirmation" : task.need === "review" ? "Ready for your review" : "For you"}: ${task.title}` : member ? `${member.client ?? member.name} wants to join` : "Something needs you";
    // WHY: Android Chrome refuses the constructor and only shows notifications from a service worker; a missed notification must never take the board down
    try {
      const shown = new Notification(view.title, { body: fresh.length > 1 ? `${body}, and ${fresh.length - 1} more` : body, tag: view.id, icon: "/icon-512.png" });
      shown.onclick = () => {
        window.focus();
        shown.close();
      };
    } catch {
      return;
    }
  }, [view]);
  useEffect(() => () => setIcon(false), []);
}
