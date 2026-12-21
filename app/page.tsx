import { Suspense } from "react";
import VotingGallery from "@/components/voting-gallery";
import { getImages, getVotingState } from "@/app/actions";

async function Gallery() {
  const [images, voting] = await Promise.all([getImages(), getVotingState()]);
  return (
    <VotingGallery
      initialImages={images}
      deadline={voting.deadline}
      votingClosed={voting.closed}
      uploadClosed={voting.uploadClosed}
      uploadDeadline={voting.uploadDeadline}
      votedCategories={voting.votedCategories}
      votedImageIds={voting.votedImageIds}
    />
  );
}

function LoadingGallery() {
  return (
    <main className="site-shell">
      <header className="topbar">
        <span className="brand">✳ CHRISTMAS YEARBOOK</span>
      </header>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">A LITTLE CHRISTMAS MAGIC</div>
          <h1>
            Season of
            <br />
            <span>memories.</span>
          </h1>
          <p>
            Share the moments that made your Christmas special. Browse, remember, and vote for your
            favorite.
          </p>
        </div>
      </section>
    </main>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<LoadingGallery />}>
      <Gallery />
    </Suspense>
  );
}
