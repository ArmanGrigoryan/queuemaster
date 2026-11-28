"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser, type Role } from "@/lib/session";
import { QueueError, callNext, complete, createCounter, createService, recall, skip, startServing, transfer, updateCounter, updateHours, updateService, updateSettings } from "@/lib/queue";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string) => Number(fd.get(k));

/** Runs a service call; a QueueError becomes a code in the URL so the page shows a translated message. */
async function run(lang: string, path: string, roles: Role[] | undefined, fn: (actor: string) => Promise<unknown>) {
  const user = await requireUser(lang, roles);
  const [base, query = ""] = path.split("?");
  const sep = query ? "&" : "?";
  try {
    await fn(user.email);
  } catch (e) {
    if (e instanceof QueueError) redirect(`/${lang}/admin${base}${query ? `?${query}` : ""}${sep}err=${e.code}${e.detail ? `&sku=${encodeURIComponent(e.detail)}` : ""}`);
    throw e;
  }
  revalidatePath(`/${lang}`, "layout");
  redirect(`/${lang}/admin${base}${query ? `?${query}` : ""}${sep}ok=1`);
}

const consolePath = (counterId: string) => `/console?counter=${counterId}`;

export async function callNextAction(lang: string, counterId: string) {
  await run(lang, consolePath(counterId), undefined, (a) => callNext(counterId, a));
}
export async function startAction(lang: string, counterId: string, ticketId: string) {
  await run(lang, consolePath(counterId), undefined, (a) => startServing(ticketId, a));
}
export async function recallAction(lang: string, counterId: string, ticketId: string) {
  await run(lang, consolePath(counterId), undefined, (a) => recall(ticketId, a));
}
export async function skipAction(lang: string, counterId: string, ticketId: string) {
  await run(lang, consolePath(counterId), undefined, (a) => skip(ticketId, a));
}
export async function completeAction(lang: string, counterId: string, ticketId: string) {
  await run(lang, consolePath(counterId), undefined, (a) => complete(ticketId, a));
}
export async function transferAction(lang: string, counterId: string, ticketId: string, fd: FormData) {
  await run(lang, consolePath(counterId), undefined, (a) => transfer(ticketId, str(fd, "to"), a));
}

// ---- Owner only ----

export async function createServiceAction(lang: string, fd: FormData) {
  await run(lang, "/setup", ["OWNER"], (a) => createService({ prefix: str(fd, "prefix"), name: str(fd, "name"), description: str(fd, "description"), defaultMinutes: num(fd, "minutes") }, a));
}
export async function updateServiceAction(lang: string, id: string, fd: FormData) {
  await run(lang, "/setup", ["OWNER"], (a) => updateService(id, { defaultMinutes: num(fd, "minutes"), active: fd.get("active") === "on" }, a));
}
export async function createCounterAction(lang: string, fd: FormData) {
  await run(lang, "/setup", ["OWNER"], (a) => createCounter(str(fd, "name"), fd.getAll("service").map(String), a));
}
export async function updateCounterAction(lang: string, id: string, fd: FormData) {
  await run(lang, "/setup", ["OWNER"], (a) => updateCounter(id, { serviceIds: fd.getAll("service").map(String), active: fd.get("active") === "on" }, a));
}
export async function hoursAction(lang: string, fd: FormData) {
  await run(lang, "/setup", ["OWNER"], (a) => updateHours([0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, opens: str(fd, `opens${dow}`), closes: str(fd, `closes${dow}`), closed: fd.get(`closed${dow}`) === "on" })), a));
}
export async function rulesAction(lang: string, fd: FormData) {
  await run(lang, "/setup", ["OWNER"], (a) => updateSettings({ maxWaiting: num(fd, "maxWaiting"), maxCalls: num(fd, "maxCalls"), displayTitle: str(fd, "displayTitle"), displayNext: num(fd, "displayNext"), announcement: str(fd, "announcement") }, a));
}
