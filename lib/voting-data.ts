import "server-only";
import { connection } from "next/server";
import { isUploadClosed } from "@/app/upload-status";
import { loadImages, readSettings, rows } from "./supabase";
import type { Gender, ImageRecord } from "./types";
import { isAdminToken } from "./admin-auth";
import { cookies } from "next/headers";

export async function getImages() {
  await connection();
  return loadImages();
}

export async function getVotingState() {
  await connection();
  const settings = await readSettings();
  const deadline = settings.votingDeadline;
  const visitorId = (await cookies()).get("voter")?.value;
  const votes = visitorId && /^[a-f0-9-]{36}$/i.test(visitorId)
    ? await rows<{ image_id: string | null; category: string }>("votes", `select=image_id,category&visitor_id=eq.${encodeURIComponent(visitorId)}&order=id.asc`)
    : [];
  return {
    deadline,
    uploadClosed: isUploadClosed(settings),
    uploadDeadline: settings.uploadDeadline ?? null,
    closed: !!deadline && Date.now() >= new Date(deadline).getTime(),
    votedCategories: [...new Set(votes.map((vote) => vote.category))],
    votedImageIds: votes.map((vote) => vote.image_id).filter((id): id is string => id !== null),
  };
}

export async function getWinners(): Promise<Record<Gender, ImageRecord | null>> {
  await connection();
  const settings = await readSettings();
  if (!settings.votingDeadline || Date.now() < new Date(settings.votingDeadline).getTime())
    return { female: null, male: null };
  const images = await loadImages();
  const pick = (gender: Gender) =>
    images.find((image) => image.id === settings.winners?.[gender] && image.gender === gender) ?? null;
  return { female: pick("female"), male: pick("male") };
}

export async function getAdminData() {
  await connection();
  if (!isAdminToken((await cookies()).get("admin")?.value)) return null;
  const [images, settings] = await Promise.all([loadImages(), readSettings()]);
  return {
    images: images.sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt)),
    deadline: settings.votingDeadline,
    uploadClosed: isUploadClosed(settings),
    uploadDeadline: settings.uploadDeadline ?? null,
    winners: settings.winners ?? {},
    closed: !!settings.votingDeadline && Date.now() >= new Date(settings.votingDeadline).getTime(),
  };
}
