"use server";

import { cookies } from "next/headers";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { connection } from "next/server";
import { isUploadClosed } from "./upload-status";

type Gender = "female" | "male";
type ImageRecord = {
  id: string;
  file: string;
  title: string;
  // ponytail: images uploaded before gender existed have no gender and cannot win; backfill by hand in data/images.json.
  gender?: Gender;
  createdAt: string;
  votes: number;
};
type VoteRecord = { visitorId: string; imageId: string; category?: string; createdAt: string };
const categoryOf = (image?: ImageRecord) => image?.gender ?? "none";
type SiteSettings = { votingDeadline: string | null; uploadClosed?: boolean; uploadDeadline?: string | null; winners?: Partial<Record<Gender, string>> };

let writeQueue = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(task, task);
  writeQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

const dataDir = path.join(process.cwd(), "data");
const uploadsDir = path.join(process.cwd(), "public", "uploads");
const recordsFile = path.join(dataDir, "images.json");
const votesFile = path.join(dataDir, "votes.json");
const settingsFile = path.join(dataDir, "settings.json");
const maxSize = 8 * 1024 * 1024;
const mimeExtensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const adminPassword = process.env.ADMIN_PASSWORD;
const adminSecret = process.env.ADMIN_SECRET || adminPassword;
function isAdminToken(token: string | undefined) {
  if (!adminSecret || !token || !/^[a-f0-9]{64}$/.test(token)) return false;
  const expected = createHmac("sha256", adminSecret).update("yearbook-admin").digest();
  return timingSafeEqual(Buffer.from(token, "hex"), expected);
}
async function loadRecords<T>(file: string): Promise<T[]> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
async function readSettings(): Promise<SiteSettings> {
  try {
    return JSON.parse(await readFile(settingsFile, "utf8")) as SiteSettings;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { votingDeadline: null };
    throw error;
  }
}
async function writeSettings(patch: Partial<SiteSettings>) {
  const next = { ...(await readSettings().catch(() => ({ votingDeadline: null }))), ...patch };
  await mkdir(dataDir, { recursive: true });
  await writeFile(settingsFile, JSON.stringify(next));
}
async function identifyImage(buffer: Buffer): Promise<string | null> {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return "image/jpeg";
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export async function adminLogin(formData: FormData) {
  const password = formData.get("password");
  if (!adminPassword || typeof password !== "string" || password.length > 256)
    return { error: "Admin login is not configured or password is invalid." };
  const submitted = createHmac("sha256", adminPassword).update(password).digest();
  const expected = createHmac("sha256", adminPassword).update(adminPassword).digest();
  if (!timingSafeEqual(submitted, expected)) return { error: "Invalid admin password." };
  if (!adminSecret) return { error: "Admin login is not configured." };
  const token = createHmac("sha256", adminSecret).update("yearbook-admin").digest("hex");
  (await cookies()).set("admin", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 8,
  });
  revalidatePath("/admin");
  return { success: true };
}

export async function adminLogout() {
  (await cookies()).delete("admin");
  revalidatePath("/admin");
}

export async function setUploadDeadline(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const value = formData.get("deadline");
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))
    return { error: "Pilih tanggal dan jam yang valid." };
  const time = new Date(value).getTime();
  if (!Number.isFinite(time) || time <= Date.now()) return { error: "Waktu penutupan harus di masa depan." };
  const saved = await serialize(async () => {
    if (isUploadClosed(await readSettings())) return false;
    await writeSettings({ uploadDeadline: new Date(time).toISOString(), uploadClosed: false });
    return true;
  });
  if (!saved) return { error: "Buka upload foto terlebih dahulu." };
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function clearUploadDeadline() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await serialize(() => writeSettings({ uploadDeadline: null, uploadClosed: false }));
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function closeUpload() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await serialize(() => writeSettings({ uploadDeadline: new Date().toISOString(), uploadClosed: false }));
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function closeVoting() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await serialize(() => writeSettings({ votingDeadline: new Date().toISOString() }));
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setVotingDeadline(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const value = formData.get("deadline");
  if (
    value !== "" &&
    (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))
  )
    return { error: "Pilih tanggal dan jam yang valid." };
  if (typeof value === "string" && value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())
      return { error: "Waktu penutupan harus di masa depan." };
  }
  const saved = await serialize(async () => {
    const { votingDeadline } = await readSettings();
    if (votingDeadline && Date.now() >= new Date(votingDeadline).getTime()) return false;
    await writeSettings({ votingDeadline: value ? new Date(String(value)).toISOString() : null });
    return true;
  });
  if (!saved) return { error: "Buka voting terlebih dahulu." };
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setVotingDuration(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const amount = Number(formData.get("amount"));
  const unit = formData.get("unit");
  const multiplier =
    unit === "minutes" ? 60_000 : unit === "hours" ? 3_600_000 : unit === "days" ? 86_400_000 : 0;
  if (
    !multiplier ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount * multiplier > 365 * 86_400_000
  )
    return { error: "Masukkan durasi yang valid (maksimal 365 hari)." };
  const saved = await serialize(async () => {
    const { votingDeadline } = await readSettings();
    if (votingDeadline && Date.now() >= new Date(votingDeadline).getTime()) return false;
    await writeSettings({ votingDeadline: new Date(Date.now() + amount * multiplier).toISOString() });
    return true;
  });
  if (!saved) return { error: "Buka voting terlebih dahulu." };
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function clearVotingDeadline() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await serialize(() => writeSettings({ votingDeadline: null }));
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setManualWinner(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const gender = formData.get("gender");
  const imageId = formData.get("imageId");
  if (gender !== "female" && gender !== "male") return { error: "Kategori tidak valid." };
  const saved = await serialize(async () => {
    const settings = await readSettings();
    const winners = { ...settings.winners };
    if (imageId === "") delete winners[gender];
    else {
      const images = await loadRecords<ImageRecord>(recordsFile);
      if (!images.some((image) => image.id === imageId && image.gender === gender)) return false;
      winners[gender] = String(imageId);
    }
    await writeSettings({ winners });
    return true;
  });
  if (!saved) return { error: "Foto tidak ditemukan atau kategorinya tidak sesuai." };
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function deleteImage(imageId: string) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  if (typeof imageId !== "string" || !/^[a-f0-9-]{36}$/i.test(imageId)) return { error: "Foto tidak valid." };
  try {
    const result = await serialize(async () => {
      const images = await loadRecords<ImageRecord>(recordsFile);
      const image = images.find((entry) => entry.id === imageId);
      if (!image) return false;
      const votes = await loadRecords<VoteRecord>(votesFile);
      // Preserve category quotas for votes created before categories were recorded.
      const updatedVotes = votes.map((vote) => vote.imageId === imageId && !vote.category
        ? { ...vote, category: categoryOf(image) } : vote);
      await writeFile(votesFile, JSON.stringify(updatedVotes));
      await writeFile(recordsFile, JSON.stringify(images.filter((entry) => entry.id !== imageId)));
      // ponytail: a failed file cleanup leaves an orphan; remove it manually from uploads.
      if (path.basename(image.file) !== image.file) return "orphan";
      try {
        await unlink(path.join(uploadsDir, image.file));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") return "orphan";
      }
      return "deleted";
    });
    if (!result) return { error: "Foto tidak ditemukan." };
    if (result === "orphan") {
      revalidatePath("/");
      revalidatePath("/admin");
      return { success: true, warning: "Foto dihapus dari galeri, tetapi file gagal dihapus dari penyimpanan. Hapus file secara manual." };
    }
  } catch {
    return { error: "Foto gagal dihapus. Silakan coba lagi." };
  }
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function getAdminData() {
  await connection();
  if (!isAdminToken((await cookies()).get("admin")?.value)) return null;
  const [images, settings] = await Promise.all([
    loadRecords<ImageRecord>(recordsFile).catch(() => []),
    readSettings().catch(() => ({ votingDeadline: null }) as SiteSettings),
  ]);
  return {
    images: images.sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt)),
    deadline: settings.votingDeadline,
    uploadClosed: isUploadClosed(settings),
    uploadDeadline: settings.uploadDeadline ?? null,
    winners: settings.winners ?? {},
    closed: !!settings.votingDeadline && Date.now() >= new Date(settings.votingDeadline).getTime(),
  };
}

export async function getVotingState() {
  await connection();
  const settings = await readSettings().catch(() => ({ votingDeadline: null }) as SiteSettings);
  const deadline = settings.votingDeadline;
  const visitorId = (await cookies()).get("voter")?.value;
  const [images, votes] = visitorId
    ? await Promise.all([
        loadRecords<ImageRecord>(recordsFile).catch(() => []),
        loadRecords<VoteRecord>(votesFile).catch(() => []),
      ])
    : [[], []];
  const votedCategories = [
    ...new Set(
      votes
        .filter((vote) => vote.visitorId === visitorId)
        .map(
          (vote) => vote.category ?? categoryOf(images.find((image) => image.id === vote.imageId)),
        ),
    ),
  ];
  return {
    deadline,
    uploadClosed: isUploadClosed(settings),
    uploadDeadline: settings.uploadDeadline ?? null,
    closed: !!deadline && Date.now() >= new Date(deadline).getTime(),
    votedCategories,
    votedImageIds: votes.filter((vote) => vote.visitorId === visitorId).map((vote) => vote.imageId),
  };
}

export async function getWinners(): Promise<Record<Gender, ImageRecord | null>> {
  await connection();
  const none = { female: null, male: null };
  const settings = await readSettings().catch(() => ({ votingDeadline: null }) as SiteSettings);
  if (!settings.votingDeadline || Date.now() < new Date(settings.votingDeadline).getTime())
    return none;
  const images = await loadRecords<ImageRecord>(recordsFile).catch(() => []);
  const pick = (gender: Gender) =>
    images.find((image) => image.id === settings.winners?.[gender] && image.gender === gender) ?? null;
  return { female: pick("female"), male: pick("male") };
}

export async function uploadImage(formData: FormData) {
  const file = formData.get("image");
  if (!(file instanceof File) || file.size < 1 || file.size > maxSize)
    return { error: "Choose an image smaller than 8 MB." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = await identifyImage(bytes);
  if (!mime || mimeExtensions[mime] !== mimeExtensions[file.type])
    return { error: "Upload a valid JPG, PNG, or WEBP image." };
  const title = String(formData.get("title") || "")
    .trim()
    .slice(0, 80);
  if (!title) return { error: "Enter a name for your photo." };
  const gender = formData.get("gender");
  if (gender !== "female" && gender !== "male")
    return { error: "Pilih jenis kelamin: perempuan atau laki-laki." };
  const id = randomUUID();
  const record: ImageRecord = {
    id,
    file: `${id}.${mimeExtensions[mime]}`,
    title,
    gender,
    createdAt: new Date().toISOString(),
    votes: 0,
  };
  await mkdir(dataDir, { recursive: true });
  await mkdir(uploadsDir, { recursive: true });
  try {
    const result = await serialize(async () => {
      if (isUploadClosed(await readSettings())) return "closed";
      const images = await loadRecords<ImageRecord>(recordsFile);
      await writeFile(path.join(uploadsDir, record.file), bytes, { flag: "wx" });
      try {
        await writeFile(recordsFile, JSON.stringify([record, ...images]));
      } catch (error) {
        await unlink(path.join(uploadsDir, record.file)).catch(() => undefined);
        throw error;
      }
    });
    if (result === "closed") return { error: "Upload foto sudah ditutup." };
  } catch {
    return { error: "Upload failed. Try again." };
  }
  revalidatePath("/");
  return { success: true };
}

export async function castVote(formData: FormData) {
  const imageId = String(formData.get("imageId") || "");
  if (!/^[a-f0-9-]{36}$/i.test(imageId)) return { error: "Invalid image." };
  const jar = await cookies();
  let visitorId = jar.get("voter")?.value;
  if (!visitorId || !/^[a-f0-9-]{36}$/i.test(visitorId)) visitorId = randomUUID();
  const result = await serialize(async () => {
    const settings = await readSettings().catch(() => ({ votingDeadline: null }));
    if (settings.votingDeadline && Date.now() >= new Date(settings.votingDeadline).getTime())
      return "closed";
    const images = await loadRecords<ImageRecord>(recordsFile);
    const target = images.find((image) => image.id === imageId);
    if (!target) return "missing";
    const votes = await loadRecords<VoteRecord>(votesFile);
    // One vote per visitor per category (female / male).
    const category = categoryOf(target);
    if (
      votes.some(
        (vote) =>
          vote.visitorId === visitorId &&
          (vote.category ?? categoryOf(images.find((image) => image.id === vote.imageId))) ===
            category,
      )
    )
      return "voted";
    const updatedImages = images.map((image) =>
      image.id === imageId ? { ...image, votes: image.votes + 1 } : image,
    );
    await mkdir(dataDir, { recursive: true });
    await writeFile(
      votesFile,
      JSON.stringify([
        ...votes,
        { visitorId, imageId, category, createdAt: new Date().toISOString() },
      ]),
    );
    await writeFile(recordsFile, JSON.stringify(updatedImages));
    return "success";
  });
  if (result === "missing") return { error: "Image not found." };
  if (result === "voted")
    return { error: "Anda sudah memberikan vote untuk kategori ini. Terima kasih!" };
  if (result === "closed") return { error: "Voting is closed." };
  jar.set("voter", visitorId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function getImages(): Promise<ImageRecord[]> {
  await connection();
  try {
    const names = await readdir(uploadsDir);
    if (!names.length) return [];
    return await loadRecords<ImageRecord>(recordsFile);
  } catch {
    return [];
  }
}
