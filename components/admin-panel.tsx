"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import LocalTime from "@/components/local-time";
import {
  adminLogin,
  adminLogout,
  clearVotingDeadline,
  setVotingDeadline,
  setVotingDuration,
  setManualWinner,
} from "@/app/actions";

type Gender = "female" | "male";
type Image = {
  id: string;
  file: string;
  title: string;
  gender?: Gender;
  createdAt: string;
  votes: number;
};
const genderLabel: Record<Gender, string> = { female: "Perempuan", male: "Laki-laki" };
type Props = {
  images: Image[];
  deadline: string | null;
  closed: boolean;
  winners: Partial<Record<Gender, string>>;
} | null;

export default function AdminPanel({ data }: { data: Props }) {
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, startTransition] = useTransition();
  if (data === null)
    return (
      <main className="admin-shell">
        <Link className="brand" href="/">
          ✳ YEARBOOK / ADMIN
        </Link>
        <form
          className="admin-login"
          action={(form) =>
            startTransition(async () => {
              const result = await adminLogin(form);
              if (result.error) setError(result.error);
              else window.location.reload();
            })
          }
        >
          <span className="eyebrow">PRIVATE DASHBOARD</span>
          <h1>Admin login</h1>
          <p>Masukkan kata sandi admin untuk melihat hasil voting.</p>
          <label htmlFor="admin-password">PASSWORD</label>
          <input
            id="admin-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <button disabled={busy}>{busy ? "CHECKING…" : "MASUK ↗"}</button>
          {error && (
            <p className="admin-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </main>
    );
  const { images, deadline, closed, winners } = data;
  const totalVotes = images.reduce((total, image) => total + image.votes, 0);
  const femaleWinner = images
    .filter((image) => image.gender === "female")
    .sort((a, b) => b.votes - a.votes)[0];
  const maleWinner = images
    .filter((image) => image.gender === "male")
    .sort((a, b) => b.votes - a.votes)[0];
  const localDeadline = deadline
    ? new Date(new Date(deadline).getTime() - new Date(deadline).getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 16)
    : "";
  const updateStatus = (result: { error?: string; success?: boolean }, successMessage: string) => {
    setError(result.error || "");
    setMessage(result.success ? successMessage : "");
    if (result.success) window.location.reload();
  };
  return (
    <main className="admin-shell">
      <header className="admin-header">
        <Link className="brand" href="/">
          ✳ CHRISTMAS YEARBOOK / ADMIN
        </Link>
        <form
          action={() =>
            startTransition(async () => {
              await adminLogout();
              window.location.reload();
            })
          }
        >
          <button className="admin-logout">LOG OUT</button>
        </form>
      </header>
      <section className="admin-content">
        <span className="eyebrow">CHRISTMAS VOTING RESULTS</span>
        <h1>Voting dashboard</h1>
        <p className="admin-description">Peringkat foto berdasarkan jumlah vote terbanyak.</p>
        <form
          className="deadline-card"
          action={(form) =>
            startTransition(async () =>
              updateStatus(await setVotingDuration(form), "Durasi voting tersimpan."),
            )
          }
        >
          <div>
            <strong>DURASI VOTING</strong>
            <p>
              {deadline ? (
                <>
                  {closed ? "Voting sudah ditutup" : "Voting ditutup"}:{" "}
                  <LocalTime
                    value={deadline}
                    options={{ dateStyle: "medium", timeStyle: "short" }}
                  />
                </>
              ) : (
                "Voting masih dibuka tanpa batas waktu."
              )}
            </p>
          </div>
          <label htmlFor="amount">BUKA VOTING SELAMA</label>
          <div className="duration-row">
            <input
              id="amount"
              name="amount"
              type="number"
              min="1"
              step="1"
              defaultValue="24"
              required
            />
            <select name="unit" defaultValue="hours" aria-label="Satuan durasi">
              <option value="minutes">Menit</option>
              <option value="hours">Jam</option>
              <option value="days">Hari</option>
            </select>
          </div>
          <div className="deadline-actions">
            <button type="submit" disabled={busy}>
              {busy ? "SAVING…" : "MULAI DURASI"}
            </button>
            <button
              type="button"
              onClick={() =>
                startTransition(async () =>
                  updateStatus(await clearVotingDeadline(), "Batas waktu dihapus; voting dibuka."),
                )
              }
            >
              HAPUS BATAS
            </button>
          </div>
          {error && (
            <p className="admin-error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="admin-success" role="status">
              {message}
            </p>
          )}
        </form>
        <form
          className="deadline-card"
          action={(form) =>
            startTransition(async () => {
              const local = String(form.get("deadline") || "");
              if (local) form.set("deadline", new Date(local).toISOString());
              return updateStatus(
                await setVotingDeadline(form),
                "Jadwal penutupan voting tersimpan.",
              );
            })
          }
        >
          <div>
            <strong>ATAU PILIH TANGGAL PENUTUPAN</strong>
          </div>
          <label htmlFor="deadline">TANGGAL & JAM</label>
          <input id="deadline" type="datetime-local" name="deadline" defaultValue={localDeadline} />
          <div className="deadline-actions">
            <button type="submit" disabled={busy}>
              SIMPAN JADWAL
            </button>
            {deadline && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  startTransition(async () =>
                    updateStatus(
                      await clearVotingDeadline(),
                      "Jadwal dibatalkan; voting dibuka kembali.",
                    ),
                  )
                }
              >
                BATALKAN JADWAL
              </button>
            )}
          </div>
        </form>
        <div className="admin-stats">
          <article>
            <span>TOTAL FOTO</span>
            <strong>{images.length}</strong>
          </article>
          <article>
            <span>TOTAL VOTE</span>
            <strong>{totalVotes}</strong>
          </article>
          <article>
            <span>JUARA PEREMPUAN</span>
            <strong>{femaleWinner?.votes ?? 0} vote</strong>
          </article>
          <article>
            <span>JUARA LAKI-LAKI</span>
            <strong>{maleWinner?.votes ?? 0} vote</strong>
          </article>
        </div>
        <section className="manual-winners">
          <h2>Pilih juara secara manual</h2>
          <p>
            Pilih satu foto perempuan dan satu foto laki-laki. Pilihan ini menggantikan hasil
            otomatis.
          </p>
          {(["female", "male"] as const).map((gender) => {
            const candidates = images.filter((image) => image.gender === gender);
            return (
              <form
                className="manual-winner-form"
                key={gender}
                action={(form) =>
                  startTransition(async () =>
                    updateStatus(
                      await setManualWinner(form),
                      `Juara ${genderLabel[gender].toLowerCase()} tersimpan.`,
                    ),
                  )
                }
              >
                <input type="hidden" name="gender" value={gender} />
                <label htmlFor={`winner-${gender}`}>Juara {genderLabel[gender]}</label>
                <select id={`winner-${gender}`} name="imageId" defaultValue={winners[gender] ?? ""}>
                  <option value="">Otomatis · vote terbanyak</option>
                  {candidates.map((image) => (
                    <option value={image.id} key={image.id}>
                      {image.title} · {image.votes} vote
                    </option>
                  ))}
                </select>
                <button disabled={busy}>SIMPAN</button>
              </form>
            );
          })}
          {error && (
            <p className="admin-error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="admin-success" role="status">
              {message}
            </p>
          )}
        </section>
        <div className="admin-table-wrap">
          <table>
            <thead>
              <tr>
                <th>RANK</th>
                <th>FOTO</th>
                <th>KATEGORI</th>
                <th>NAMA FOTO</th>
                <th>TANGGAL UPLOAD</th>
                <th>VOTE</th>
              </tr>
            </thead>
            <tbody>
              {images.length ? (
                [...images]
                  .sort((a, b) => {
                    const categoryOrder =
                      (a.gender === "female" ? 0 : a.gender === "male" ? 1 : 2) -
                      (b.gender === "female" ? 0 : b.gender === "male" ? 1 : 2);
                    return (
                      categoryOrder || b.votes - a.votes || a.createdAt.localeCompare(b.createdAt)
                    );
                  })
                  .map((image, index, sorted) => {
                    const rank =
                      sorted.filter(
                        (entry, entryIndex) => entryIndex < index && entry.gender === image.gender,
                      ).length + 1;
                    return (
                      <tr key={image.id}>
                        <td>
                          <span
                            className={`rank-badge ${rank === 1 && image.gender ? "rank-winner" : ""}`}
                          >
                            {String(rank).padStart(2, "0")}
                          </span>
                        </td>
                        <td>
                          <img
                            className="admin-thumb"
                            src={`/uploads/${encodeURIComponent(image.file)}`}
                            alt=""
                          />
                        </td>
                        <td>{image.gender ? genderLabel[image.gender] : "Belum dikategorikan"}</td>
                        <td className="admin-title">{image.title}</td>
                        <td>
                          <LocalTime
                            value={image.createdAt}
                            options={{ year: "numeric", month: "short", day: "numeric" }}
                          />
                        </td>
                        <td>
                          <strong className="vote-total">{image.votes}</strong>
                        </td>
                      </tr>
                    );
                  })
              ) : (
                <tr>
                  <td colSpan={6}>Belum ada foto yang diupload.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
