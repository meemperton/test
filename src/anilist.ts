// Recommendations from AniList (the same service Eclipse uses for its trending list).
export interface Rec {
  id: number;
  title: string;
  altTitle?: string;
  cover: string;
  color?: string | null;
  genres: string[];
  score?: number | null;
}

const QUERY = `query($genres: [String], $exclude: [Int]) {
  Page(perPage: 24) {
    media(type: MANGA, sort: TRENDING_DESC, isAdult: false, genre_in: $genres, id_not_in: $exclude) {
      id
      title { english romaji }
      coverImage { large color }
      genres
      averageScore
    }
  }
}`;

interface Media {
  id: number;
  title: { english: string | null; romaji: string };
  coverImage: { large: string; color: string | null };
  genres: string[];
  averageScore: number | null;
}

async function fetchRecs(genres: string[] | null): Promise<Rec[]> {
  const cacheKey = `anilist:${genres?.join(",") ?? "trending"}`;
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch {
    /* no cache available */
  }
  const res = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { genres } }),
  });
  if (!res.ok) throw new Error(`AniList answered ${res.status}`);
  const body = await res.json();
  const recs: Rec[] = (body.data.Page.media as Media[]).map((m) => ({
    id: m.id,
    title: m.title.english || m.title.romaji,
    altTitle: m.title.english ? m.title.romaji : undefined,
    cover: m.coverImage.large,
    color: m.coverImage.color,
    genres: m.genres,
    score: m.averageScore,
  }));
  try {
    sessionStorage.setItem(cacheKey, JSON.stringify(recs));
  } catch {
    /* fine without cache */
  }
  return recs;
}

export const trending = () => fetchRecs(null);

/** Trending series in the genres you read most. */
export function forYou(genres: string[]) {
  return fetchRecs(genres.length ? genres : null);
}

/** Your most-read genres, from your library's genre tags. */
export function topGenres(genreLists: string[][], count = 2): string[] {
  const known = new Set([
    "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror", "Mahou Shoujo", "Mecha", "Music",
    "Mystery", "Psychological", "Romance", "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller",
  ]);
  const counts = new Map<string, number>();
  for (const list of genreLists) {
    for (const g of list) {
      const name = g.trim().replace(/^Sci-fi$/i, "Sci-Fi").replace(/^Slice-of-life$/i, "Slice of Life");
      if (known.has(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([g]) => g);
}
