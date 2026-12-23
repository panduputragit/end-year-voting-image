import "server-only";
import type { DbImage, DbSettings, ImageRecord, SiteSettings } from "./types";

function config() {
  const local = process.env.NODE_ENV !== "production";
  const url = (local ? process.env.SUPABASE_URL_LOCAL : process.env.SUPABASE_URL)?.replace(/\/$/, "");
  const key = local ? process.env.SUPABASE_SECRET_KEY_LOCAL : process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error(`Supabase ${local ? "local" : "production"} is not configured.`);
  return { url, key };
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, key } = config();
  const headers = new Headers(init.headers);
  headers.set("apikey", key);
  headers.set("Authorization", `Bearer ${key}`);
  const response = await fetch(`${url}${path}`, { ...init, headers, cache: "no-store" });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Supabase request failed (${response.status}): ${detail}`);
  }
  if (response.status === 204 || response.status === 205) return undefined as T;
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Supabase returned a non-JSON response.");
  return response.json() as Promise<T>;
}

export async function rows<T>(table: string, query: string): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await request<T[]>(`/rest/v1/${table}?${query}&limit=1000&offset=${offset}`);
    if (!Array.isArray(page)) throw new Error(`Supabase returned invalid rows for ${table}.`);
    all.push(...page);
    if (page.length < 1000) return all;
  }
}

export async function readSettings(): Promise<SiteSettings> {
  const result = await request<DbSettings[]>("/rest/v1/site_settings?id=eq.true&select=voting_deadline,upload_closed,upload_deadline,winners");
  if (!result[0]) throw new Error("Missing site settings.");
  const settings = result[0];
  return {
    votingDeadline: settings.voting_deadline,
    uploadClosed: settings.upload_closed,
    uploadDeadline: settings.upload_deadline,
    winners: settings.winners ?? {},
  };
}

export async function writeSettings(patch: Partial<SiteSettings>) {
  const body: Record<string, unknown> = {};
  if ("votingDeadline" in patch) body.voting_deadline = patch.votingDeadline;
  if ("uploadClosed" in patch) body.upload_closed = patch.uploadClosed;
  if ("uploadDeadline" in patch) body.upload_deadline = patch.uploadDeadline;
  if ("winners" in patch) body.winners = patch.winners;
  await request("/rest/v1/site_settings?id=eq.true", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(body),
  });
}

export async function loadImages(): Promise<ImageRecord[]> {
  const [images, votes] = await Promise.all([
    rows<DbImage>("images", "select=id,file,title,gender,created_at&order=created_at.asc,id.asc"),
    rows<{ image_id: string | null }>("votes", "select=image_id&order=id.asc"),
  ]);
  const counts = new Map<string, number>();
  for (const vote of votes) if (vote.image_id) counts.set(vote.image_id, (counts.get(vote.image_id) ?? 0) + 1);
  return images.map((image) => ({
    id: image.id,
    file: image.file,
    title: image.title,
    gender: image.gender ?? undefined,
    createdAt: image.created_at,
    votes: counts.get(image.id) ?? 0,
  }));
}
