"use client";

import { useEffect, useState, useTransition } from "react";
import LocalTime from "@/components/local-time";
import { castVote, getWinners, uploadImage } from "@/app/actions";

type Gender = "female" | "male";
type ImageRecord = {
  id: string;
  file: string;
  title: string;
  gender?: Gender;
  createdAt: string;
  votes: number;
};
type Winners = Record<Gender, ImageRecord | null>;
const genderLabel: Record<Gender, string> = { female: "Perempuan", male: "Laki-laki" };

const confettiColors = ["#bc0a0f", "#0b5d3b", "#b07d26", "#f6df9d", "#fff"];
function Celebration({ winners, onClose }: { winners: Winners; onClose: () => void }) {
  const entries = (["female", "male"] as const).flatMap((gender) =>
    winners[gender] ? [[gender, winners[gender]] as const] : [],
  );
  return (
    <div className="celebration" role="dialog" aria-modal="true" aria-labelledby="winner-title">
      <div className="confetti" aria-hidden="true">
        {Array.from({ length: 64 }, (_, i) => (
          <i
            key={i}
            style={{
              left: `${(i * 37) % 100}%`,
              background: confettiColors[i % confettiColors.length],
              animationDelay: `${(i % 12) * 0.25}s`,
              animationDuration: `${3 + (i % 5) * 0.6}s`,
            }}
          />
        ))}
      </div>
      <div className="winner-stage">
        <span className="winner-eyebrow">🎄 VOTING SELESAI 🎄</span>
        <h2 id="winner-title">Para Juara!</h2>
        <div className="winner-grid">
          {entries.map(([gender, winner], index) => (
            <div
              className={`winner-card winner-${gender}`}
              key={gender}
              style={{ animationDelay: `${0.5 + index * 1.1}s` }}
            >
              <span className="winner-badge">🏆 JUARA 1 · {genderLabel[gender].toUpperCase()}</span>
              <img src={winner.file} alt={winner.title} />
              <strong>{winner.title}</strong>
              <p>
                {winner.votes} {winner.votes === 1 ? "vote" : "votes"}
              </p>
            </div>
          ))}
        </div>
        <p className="winner-merry">Merry Christmas!</p>
        <button className="winner-close" onClick={onClose}>
          LIHAT GALERI
        </button>
      </div>
    </div>
  );
}

function Countdown({ remaining }: { remaining: number }) {
  const total = Math.floor(remaining / 1000);
  const units = [
    ["HARI", Math.floor(total / 86400)],
    ["JAM", Math.floor((total % 86400) / 3600)],
    ["MENIT", Math.floor((total % 3600) / 60)],
    ["DETIK", total % 60],
  ] as const;
  return (
    <div className="countdown" role="timer" aria-label="Sisa waktu voting">
      {units.map(([label, value]) => (
        <div key={label}>
          <strong>{String(value).padStart(2, "0")}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

export default function VotingGallery({
  initialImages = [],
  deadline = null,
  votingClosed: serverClosed = false,
  uploadClosed: serverUploadClosed = false,
  uploadDeadline = null,
  votedCategories = [],
  votedImageIds = [],
}: {
  initialImages?: ImageRecord[];
  deadline?: string | null;
  votingClosed?: boolean;
  uploadClosed?: boolean;
  uploadDeadline?: string | null;
  votedCategories?: string[];
  votedImageIds?: string[];
}) {
  const [images, setImages] = useState(initialImages);
  const [notice, setNotice] = useState("");
  const [busy, startTransition] = useTransition();
  const [preview, setPreview] = useState("");
  const [voted, setVoted] = useState<string[]>(votedCategories);
  const [myVotes, setMyVotes] = useState<string[]>(votedImageIds);
  const [remaining, setRemaining] = useState<number | null>(null);
  const votingClosed = serverClosed || remaining === 0;
  const [uploadExpired, setUploadExpired] = useState(false);
  const uploadClosed = serverUploadClosed || uploadExpired;
  const [winners, setWinners] = useState<Winners | null>(null);
  const [celebrate, setCelebrate] = useState(false);

  useEffect(() => {
    if (!votingClosed) return;
    let active = true;
    let timer: number | undefined;
    const load = (attempt: number) =>
      getWinners().then((result) => {
        if (!active) return;
        if (result.female || result.male) {
          setWinners(result);
          if (!serverClosed) setCelebrate(true);
        } else if (attempt < 3) timer = window.setTimeout(() => load(attempt + 1), 1500); // server clock may lag the browser
      });
    load(0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [votingClosed, serverClosed]);

  useEffect(() => {
    if (!deadline) return;
    const update = () => setRemaining(Math.max(0, new Date(deadline).getTime() - Date.now()));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  useEffect(() => {
    if (!uploadDeadline) return;
    const update = () => setUploadExpired(Date.now() >= new Date(uploadDeadline).getTime());
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [uploadDeadline]);

  function submitUpload(formData: FormData) {
    const file = formData.get("image");
    if (file instanceof File && file.size > 20 * 1024 * 1024) {
      setNotice("Choose an image no larger than 20 MB.");
      return;
    }
    startTransition(async () => {
      const result = await uploadImage(formData);
      setNotice(result.error || "Your photo is in the gallery.");
      if (result.success) window.location.reload();
    });
  }

  function vote(imageId: string) {
    if (votingClosed) {
      setNotice("Voting is closed. Merry Christmas!");
      return;
    }
    const formData = new FormData();
    formData.set("imageId", imageId);
    startTransition(async () => {
      const result = await castVote(formData);
      setNotice(result.error || "Your vote is in. Thanks for being part of the memories!");
      if (result.success) {
        const category = images.find((image) => image.id === imageId)?.gender ?? "none";
        setVoted((current) => [...current, category]);
        setMyVotes((current) => [...current, imageId]);
        setImages((current) =>
          current.map((image) =>
            image.id === imageId ? { ...image, votes: image.votes + 1 } : image,
          ),
        );
      }
    });
  }

  return (
    <main className="site-shell">
      <header className="topbar">
        <a className="brand" href="#home">
          <span className="brand-mark">✳</span> CHRISTMAS YEARBOOK
        </a>
        <a className="top-link" href="#gallery">
          THE GALLERY <span>↘</span>
        </a>
      </header>
      <section className="hero" id="home">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="live-dot" /> A LITTLE CHRISTMAS MAGIC
          </div>
          <h1>
            Season of
            <br />
            <span>memories.</span>
          </h1>
          <p>
            Share the moments that made your Christmas special. Browse, remember, and vote for your
            favorite.
          </p>
          {deadline && (
            <div className="countdown-block">
              <p className="deadline-note">
                {votingClosed ? "VOTING SUDAH DITUTUP" : "VOTING DITUTUP DALAM"}
              </p>
              {!votingClosed && remaining !== null && <Countdown remaining={remaining} />}
              <p className="deadline-date">
                <LocalTime value={deadline} options={{ dateStyle: "medium", timeStyle: "short" }} />
              </p>
            </div>
          )}
          <a className="primary-link" href="#upload">
            ADD YOUR PHOTO <span>↗</span>
          </a>
        </div>
        <div className="hero-art" aria-label="A colorful snapshot collage">
          <div className="tape" />
          <div className="art-card art-one">
            <div className="sun" />
            <div className="hill hill-one" />
            <div className="hill hill-two" />
            <span>somewhere in june</span>
          </div>
          <div className="art-card art-two">
            <div className="flower">✳</div>
            <span>the good stuff</span>
          </div>
          <div className="art-card art-three">
            <span className="snapshot">✦</span>
            <span>together, always</span>
          </div>
          <span className="scribble">what a year! ↗</span>
        </div>
        <div className="hero-meta">
          <span>01 — 12 / 2025</span>
          <span>A COLLECTIVE ALBUM</span>
          <span>SCROLL TO REMEMBER ↓</span>
        </div>
      </section>
      <section className="upload-section" id="upload">
        <div>
          <div className="eyebrow">
            YOUR TURN <span className="section-index">01</span>
          </div>
          <h2>
            Add to the
            <br />
            <span>album.</span>
          </h2>
          <p>Pick a moment that made your year yours. Photos only, please.</p>
        </div>
        {uploadClosed ? (
          <div className="upload-closed" role="status">
            <span className="upload-closed-sparkle" aria-hidden="true">✳</span>
            <span className="upload-closed-label">THE ALBUM IS SEALED</span>
            <h3>Kenangan sudah <em>terkumpul.</em></h3>
            <p>Terima kasih sudah berbagi cerita. Upload foto telah ditutup, tetapi kenangannya tetap bisa dinikmati.</p>
            <a href="#gallery">LIHAT GALERI <span aria-hidden="true">↗</span></a>
          </div>
        ) : <form className="upload-card" action={submitUpload}>
          <label className="upload-drop" htmlFor="photo">
            <span className="upload-symbol">＋</span>
            <strong>{preview ? "Looking good." : "Drop a photo here"}</strong>
            <span>
              {preview
                ? "Choose another image anytime"
                : "or click to browse · JPG, PNG, WEBP · up to 20MB"}
            </span>
            <input
              id="photo"
              name="image"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              required
              onChange={(event) =>
                setPreview(
                  event.target.files?.[0] ? URL.createObjectURL(event.target.files[0]) : "",
                )
              }
            />
            {preview && <img className="preview" src={preview} alt="Selected photo preview" />}
          </label>
          <label className="title-label" htmlFor="title">
            NAMA FOTO <span>WAJIB</span>
          </label>
          <input
            className="title-input"
            id="title"
            name="title"
            type="text"
            maxLength={80}
            placeholder="Contoh: Andi"
            required
          />
          <fieldset className="gender-field">
            <legend>
              JENIS KELAMIN <span>WAJIB</span>
            </legend>
            <label>
              <input type="radio" name="gender" value="female" required />
              <span>♀ Perempuan</span>
            </label>
            <label>
              <input type="radio" name="gender" value="male" required />
              <span>♂ Laki-laki</span>
            </label>
          </fieldset>
          <button className="submit-button" disabled={busy}>
            {busy ? "ADDING YOUR PHOTO…" : "ADD TO THE ALBUM ↗"}
          </button>
          <p className="privacy-note">Satu kesempatan upload per perangkat/browser. Foto yang sudah dikirim tidak dapat dikirim ulang.</p>
        </form>}
      </section>
      {winners && (
        <div className="winner-banners">
          {(["female", "male"] as const).map(
            (gender) =>
              winners[gender] && (
                <section className="winner-banner" key={gender}>
                  <img
                    src={winners[gender].file}
                    alt={winners[gender].title}
                  />
                  <div>
                    <span className="eyebrow">
                      🏆 JUARA 1 · {genderLabel[gender].toUpperCase()}
                    </span>
                    <h2>{winners[gender].title}</h2>
                    <p>
                      {winners[gender].votes} {winners[gender].votes === 1 ? "vote" : "votes"}
                    </p>
                  </div>
                </section>
              ),
          )}
        </div>
      )}
      <section className="gallery-section" id="gallery">
        <div className="gallery-heading">
          <div>
            <div className="eyebrow">
              THE COLLECTIVE ALBUM <span className="section-index">02</span>
            </div>
            <h2>
              Remember <span>this?</span>
            </h2>
          </div>
          <span className="gallery-note">THE YEAR, AS WE SAW IT</span>
        </div>
        <div className="gallery-grid">
          {images.length ? (
            [...images].reverse().map((image, index) => (
              <article className="photo-card" key={image.id}>
                <div className="photo-wrap">
                  <img
                    src={image.file}
                    alt={image.title}
                    loading="lazy"
                  />
                  <span className="photo-number">NO. {String(index + 1).padStart(2, "0")}</span>
                  {image.gender && (
                    <span className={`photo-gender gender-${image.gender}`}>
                      {image.gender === "female" ? "♀" : "♂"} {genderLabel[image.gender]}
                    </span>
                  )}
                </div>
                <div className="photo-info">
                  <div>
                    <h3>{image.title}</h3>
                    <p>
                      <LocalTime
                        value={image.createdAt}
                        options={{ month: "short", day: "numeric" }}
                      />{" "}
                      · {image.votes} {image.votes === 1 ? "love" : "loves"}
                    </p>
                  </div>
                  {(() => {
                    const mine = myVotes.includes(image.id);
                    const quotaUsed = !mine && voted.includes(image.gender ?? "none");
                    return (
                      <button
                        className={`vote-button ${mine ? "is-voted" : ""} ${quotaUsed ? "is-used" : ""}`}
                        onClick={() => vote(image.id)}
                        disabled={busy || mine || quotaUsed || votingClosed}
                        title={
                          quotaUsed
                            ? `Anda sudah memakai vote untuk kategori ${image.gender ? genderLabel[image.gender] : "ini"}`
                            : undefined
                        }
                        aria-label={`Vote for ${image.title}`}
                      >
                        {mine ? "♥" : "♡"}{" "}
                        <span>
                          {votingClosed
                            ? "VOTING CLOSED"
                            : mine
                              ? "VOTED"
                              : quotaUsed
                                ? "KUOTA HABIS"
                                : "LOVE THIS"}
                        </span>
                      </button>
                    );
                  })()}
                </div>
              </article>
            ))
          ) : (
            <div className="empty-state">
              <span>✳</span>
              <h3>The first memory is yours.</h3>
              <p>Upload a photo to start our collective album.</p>
            </div>
          )}
        </div>
      </section>
      <footer className="footer">
        <a className="brand" href="#home">
          <span className="brand-mark">✳</span> CHRISTMAS YEARBOOK
        </a>
        <span>MADE OF MOMENTS, MADE TOGETHER.</span>
        <a href="#home">BACK TO TOP ↑</a>
      </footer>
      {celebrate && winners && (
        <Celebration winners={winners} onClose={() => setCelebrate(false)} />
      )}
      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button aria-label="Dismiss notification" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
    </main>
  );
}
