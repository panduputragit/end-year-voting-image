"use server";

import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { isUploadClosed } from "./upload-status";
import { authenticateAdmin, logoutAdmin, requireAdmin } from "@/lib/admin-auth";
import { identifyImage, maxImageSize, mimeExtensions } from "@/lib/image-validation";
import { loadImages, readSettings, request, rows, writeSettings } from "@/lib/supabase";
import { getAdminData, getImages, getVotingState, getWinners } from "@/lib/voting-data";

const uuidPattern = /^[a-f0-9-]{36}$/i;
const deadlinePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const unauthorized = { error: "Unauthorized." };
type ActionResult = { error?: string; success?: boolean; warning?: string };

function refreshVotingPages() {
  revalidatePath("/");
  revalidatePath("/admin");
}

function validFutureDeadline(value: unknown) {
  if (typeof value !== "string" || !deadlinePattern.test(value)) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) && time > Date.now() ? new Date(time).toISOString() : null;
}

async function openVotingSettings() {
  const { votingDeadline } = await readSettings();
  return !votingDeadline || Date.now() < new Date(votingDeadline).getTime();
}

async function getOrCreateVisitorId(cookieName: "uploader" | "voter") {
  const jar = await cookies();
  const saved = jar.get(cookieName)?.value;
  return { jar, visitorId: saved && uuidPattern.test(saved) ? saved : randomUUID() };
}

function setVisitorCookie(jar: Awaited<ReturnType<typeof cookies>>, name: "uploader" | "voter", value: string) {
  jar.set(name, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

async function removePhotoObject(key: string) {
  await request("/storage/v1/object/photos", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: [key] }),
  });
}

export async function adminLogin(formData: FormData) {
  const result = await authenticateAdmin(formData.get("password"));
  if (result.success) revalidatePath("/admin");
  return result;
}

export async function adminLogout() {
  await logoutAdmin();
  revalidatePath("/admin");
}

export async function setUploadDeadline(formData: FormData) {
  if (!(await requireAdmin())) return unauthorized;
  const deadline = validFutureDeadline(formData.get("deadline"));
  if (!deadline) return { error: "Pilih tanggal dan jam yang valid." };
  if (isUploadClosed(await readSettings())) return { error: "Buka upload foto terlebih dahulu." };
  await writeSettings({ uploadDeadline: deadline, uploadClosed: false });
  refreshVotingPages();
  return { success: true };
}

export async function clearUploadDeadline() {
  if (!(await requireAdmin())) return unauthorized;
  await writeSettings({ uploadDeadline: null, uploadClosed: false });
  refreshVotingPages();
  return { success: true };
}

export async function closeUpload() {
  if (!(await requireAdmin())) return unauthorized;
  await writeSettings({ uploadDeadline: new Date().toISOString(), uploadClosed: false });
  refreshVotingPages();
  return { success: true };
}

export async function closeVoting() {
  if (!(await requireAdmin())) return unauthorized;
  await writeSettings({ votingDeadline: new Date().toISOString() });
  refreshVotingPages();
  return { success: true };
}

export async function setVotingDeadline(formData: FormData) {
  if (!(await requireAdmin())) return unauthorized;
  const value = formData.get("deadline");
  if (value !== "" && !validFutureDeadline(value)) return { error: "Pilih tanggal dan jam yang valid." };
  if (!(await openVotingSettings())) return { error: "Buka voting terlebih dahulu." };
  await writeSettings({ votingDeadline: value ? validFutureDeadline(value) : null });
  refreshVotingPages();
  return { success: true };
}

export async function setVotingDuration(formData: FormData) {
  if (!(await requireAdmin())) return unauthorized;
  const amount = Number(formData.get("amount"));
  const unit = formData.get("unit");
  const multiplier = unit === "minutes" ? 60_000 : unit === "hours" ? 3_600_000 : unit === "days" ? 86_400_000 : 0;
  if (!multiplier || !Number.isInteger(amount) || amount < 1 || amount * multiplier > 365 * 86_400_000)
    return { error: "Masukkan durasi yang valid (maksimal 365 hari)." };
  if (!(await openVotingSettings())) return { error: "Buka voting terlebih dahulu." };
  await writeSettings({ votingDeadline: new Date(Date.now() + amount * multiplier).toISOString() });
  refreshVotingPages();
  return { success: true };
}

export async function clearVotingDeadline() {
  if (!(await requireAdmin())) return unauthorized;
  await writeSettings({ votingDeadline: null });
  refreshVotingPages();
  return { success: true };
}

export async function setManualWinner(formData: FormData) {
  if (!(await requireAdmin())) return unauthorized;
  const gender = formData.get("gender");
  const imageId = formData.get("imageId");
  if (gender !== "female" && gender !== "male") return { error: "Kategori tidak valid." };
  const winners = { ...(await readSettings()).winners };
  if (imageId === "") delete winners[gender];
  else {
    const images = await loadImages();
    if (!images.some((image) => image.id === imageId && image.gender === gender))
      return { error: "Foto tidak ditemukan atau kategorinya tidak sesuai." };
    winners[gender] = String(imageId);
  }
  await writeSettings({ winners });
  refreshVotingPages();
  return { success: true };
}

export async function deleteImage(imageId: string): Promise<ActionResult> {
  if (!(await requireAdmin())) return unauthorized;
  if (!uuidPattern.test(imageId)) return { error: "Foto tidak valid." };

  let key: string;
  let url: string;
  try {
    ({ url } = getSupabaseStorageUrl());
    const images = await request<{ id: string; file: string }[]>(`/rest/v1/images?id=eq.${encodeURIComponent(imageId)}&select=id,file`);
    if (!images.length) return { error: "Foto tidak ditemukan." };
    key = getStorageKey(images[0].file, url);
  } catch {
    return { error: "Foto gagal ditemukan atau URL penyimpanan tidak valid." };
  }

  try {
    await request(`/rest/v1/images?id=eq.${encodeURIComponent(imageId)}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
  } catch {
    return { error: "Foto gagal dihapus. Silakan coba lagi." };
  }

  try {
    await removePhotoObject(key);
  } catch {
    refreshVotingPages();
    return { success: true, warning: "Foto dihapus dari galeri, tetapi file gagal dihapus dari penyimpanan. Hapus file secara manual." };
  }
  refreshVotingPages();
  return { success: true };
}

function getSupabaseStorageUrl() {
  const local = process.env.NODE_ENV !== "production";
  const url = (local ? process.env.SUPABASE_URL_LOCAL : process.env.SUPABASE_URL)?.replace(/\/$/, "");
  if (!url) throw new Error("Supabase URL is not configured.");
  return { url };
}

function getStorageKey(file: string, url: string) {
  const prefix = `${url}/storage/v1/object/public/photos/`;
  if (!file.startsWith(prefix)) throw new Error("Invalid storage URL.");
  return file.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
}

export { getAdminData, getImages, getVotingState, getWinners };

export async function uploadImage(formData: FormData) {
  const file = formData.get("image");
  if (!(file instanceof File) || file.size < 1 || file.size > maxImageSize)
    return { error: "Choose an image no larger than 4 MB." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = await identifyImage(bytes);
  if (!mime || mimeExtensions[mime] !== mimeExtensions[file.type])
    return { error: "Upload a valid JPG, PNG, or WEBP image." };

  const title = String(formData.get("title") || "").trim().slice(0, 80);
  if (!title) return { error: "Enter a name for your photo." };
  const gender = formData.get("gender");
  if (gender !== "female" && gender !== "male") return { error: "Pilih jenis kelamin: perempuan atau laki-laki." };

  const { jar, visitorId } = await getOrCreateVisitorId("uploader");
  const key = `${randomUUID()}.${mimeExtensions[mime]}`;
  try {
    if (isUploadClosed(await readSettings())) return { error: "Upload foto sudah ditutup." };
    const existing = await rows<{ id: number }>("uploads", `select=id&visitor_id=eq.${encodeURIComponent(visitorId)}`);
    if (existing.length) return { error: "Anda sudah pernah mengunggah foto." };
    const { url } = getSupabaseStorageUrl();
    await request(`/storage/v1/object/photos/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": mime },
      body: bytes,
    });
    const registered = await request<string>("/rest/v1/rpc/register_upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_visitor_id: visitorId,
        p_file: `${url}/storage/v1/object/public/photos/${encodeURIComponent(key)}`,
        p_title: title,
        p_gender: gender,
      }),
    });
    if (registered !== "success") {
      await removePhotoObject(key).catch(() => undefined);
      return { error: uploadRegistrationError(registered) };
    }
  } catch (error) {
    await removePhotoObject(key).catch(() => undefined);
    if (error instanceof Error && error.message.includes("already_uploaded"))
      return { error: "Anda sudah pernah mengunggah foto." };
    console.error("Upload failed:", error);
    return { error: "Upload gagal. Periksa konfigurasi Supabase, migrasi upload, dan Storage bucket `photos`." };
  }
  setVisitorCookie(jar, "uploader", visitorId);
  revalidatePath("/");
  return { success: true };
}

function uploadRegistrationError(status: string) {
  if (status === "duplicate") return "Anda sudah pernah mengunggah foto.";
  if (status === "closed") return "Upload foto sudah ditutup.";
  return `Upload belum terdaftar (status: ${String(status).slice(0, 80)}). Periksa RPC register_upload di Supabase.`;
}

export async function castVote(formData: FormData) {
  const imageId = String(formData.get("imageId") || "");
  if (!uuidPattern.test(imageId)) return { error: "Invalid image." };
  const { jar, visitorId } = await getOrCreateVisitorId("voter");
  // The RPC locks site_settings and inserts the vote in one database transaction.
  const result = await request<string>("/rest/v1/rpc/cast_vote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ p_visitor_id: visitorId, p_image_id: imageId }),
  });
  if (result === "missing") return { error: "Image not found." };
  if (result === "voted") return { error: "Anda sudah memberikan vote untuk kategori ini. Terima kasih!" };
  if (result === "closed") return { error: "Voting is closed." };
  if (result !== "success") return { error: "Vote failed. Try again." };
  setVisitorCookie(jar, "voter", visitorId);
  refreshVotingPages();
  return { success: true };
}
