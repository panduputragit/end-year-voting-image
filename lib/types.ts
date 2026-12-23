export type Gender = "female" | "male";

export type ImageRecord = {
  id: string;
  file: string;
  title: string;
  // ponytail: legacy rows without gender cannot win until manually backfilled.
  gender?: Gender;
  createdAt: string;
  votes: number;
};

export type SiteSettings = {
  votingDeadline: string | null;
  uploadClosed?: boolean;
  uploadDeadline?: string | null;
  winners?: Partial<Record<Gender, string>>;
};

export type DbImage = {
  id: string;
  file: string;
  title: string;
  gender: Gender | null;
  created_at: string;
};

export type DbSettings = {
  voting_deadline: string | null;
  upload_closed: boolean;
  upload_deadline: string | null;
  winners: Partial<Record<Gender, string>> | null;
};
