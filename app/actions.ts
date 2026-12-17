"use server";

import { cookies } from "next/headers";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { connection } from "next/server";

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
type SiteSettings = { votingDeadline: string | null; winners?: Partial<Record<Gender, string>> };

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
  await writeSettings({ votingDeadline: value ? new Date(String(value)).toISOString() : null });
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
  await writeSettings({ votingDeadline: new Date(Date.now() + amount * multiplier).toISOString() });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function clearVotingDeadline() {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  await writeSettings({ votingDeadline: null });
  revalidatePath("/");
  revalidatePath("/admin");
  return { success: true };
}

export async function setManualWinner(formData: FormData) {
  if (!isAdminToken((await cookies()).get("admin")?.value)) return { error: "Unauthorized." };
  const gender = formData.get("gender");
  const imageId = formData.get("imageId");
  if (gender !== "female" && gender !== "male") return { error: "Kategori tidak valid." };
  const settings = await readSettings().catch(() => ({ votingDeadline: null }) as SiteSettings);
  const winners = { ...settings.winners };
  if (imageId === "") delete winners[gender];
  else {
    const images = await loadRecords<ImageRecord>(recordsFile).catch(() => []);
    if (!images.some((image) => image.id === imageId && image.gender === gender))
      return { error: "Foto tidak ditemukan atau kategorinya tidak sesuai." };
    winners[gender] = String(imageId);
  }
  await serialize(() => writeSettings({ winners }));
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
    winners: settings.winners ?? {},
    closed: !!settings.votingDeadline && Date.now() >= new Date(settings.votingDeadline).getTime(),
  };
}

export async function getVotingState() {
  await connection();
  const deadline = (await readSettings().catch(() => ({ votingDeadline: null }))).votingDeadline;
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
  // Admin's manual pick wins; otherwise fall back to the most-voted photo.
  const pick = (gender: Gender) =>
    images.find((image) => image.id === settings.winners?.[gender] && image.gender === gender) ??
    images
      .filter((image) => image.gender === gender && image.votes > 0)
      .sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt))[0] ??
    null;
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
    await serialize(async () => {
      const images = await loadRecords<ImageRecord>(recordsFile);
      await writeFile(path.join(uploadsDir, record.file), bytes, { flag: "wx" });
      try {
        await writeFile(recordsFile, JSON.stringify([record, ...images]));
      } catch (error) {
        await unlink(path.join(uploadsDir, record.file)).catch(() => undefined);
        throw error;
      }
    });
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
