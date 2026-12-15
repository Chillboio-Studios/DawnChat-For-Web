import { createSignal } from "solid-js";

export type GifboxMediaFormat =
  | "gif_high"
  | "gif_low"
  | "mp4"
  | "webm"
  | "thumbnail"
  | "poster";

export type GifboxMedia = {
  url: string;
  width: number;
  height: number;
  size: number;
  /**
   * Duration in milliseconds
   */
  duration: number | null;
};

export type GifboxGif = {
  id: string;
  title: string;
  description: string;
  /**
   * Share page URL
   */
  url: string;
  tags: string[];
  media: Partial<Record<GifboxMediaFormat, GifboxMedia>>;
};

export type GifboxPage = { results: GifboxGif[]; nextCursor: string | null };

export type GifboxCategory = {
  name: string;
  query: string;
  emoji: string;
  /**
   * Media of the category's top search result
   */
  preview: GifboxGif["media"];
  special?: true;
  /**
   * CSS gradient for highlighted categories
   */
  gradient?: string;
};

export type GifboxCategoryList = {
  categories: GifboxCategory[];
  /**
   * Media of the top featured GIF; null when nothing is featured
   */
  featured: { preview: GifboxGif["media"] } | null;
};

export class GifboxError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    message?: string,
  ) {
    super(message ?? `Gifbox request failed: ${status}`);
  }
}

type Params = Record<string, string | undefined>;
type ApiMode = "picker" | "legacy";
type AuthHeader = () => [string, string];

const apiModes = new Map<string, ApiMode>();
const [apiModeRevision, setApiModeRevision] = createSignal(0);
const FALLBACK_STATUSES = new Set([400, 401, 403, 404, 405, 422, 501]);

function setApiMode(origin: string, mode: ApiMode) {
  if (apiModes.get(origin) === mode) return;
  apiModes.set(origin, mode);
  setApiModeRevision((revision) => revision + 1);
}

type LegacyMediaObject = {
  url: string;
  dimensions?: number[];
  width?: number;
  height?: number;
};

type LegacyGif = {
  id?: string | number;
  title?: string;
  description?: string;
  url: string;
  media_formats: Record<string, LegacyMediaObject>;
};

type LegacyPage = { results: LegacyGif[]; next?: string };

type LegacyCategory = { title: string; image: string };

function convertLegacyMedia(
  object: LegacyMediaObject | undefined,
): GifboxMedia | undefined {
  if (!object) return;

  return {
    url: object.url,
    width: object.width ?? object.dimensions?.[0] ?? 0,
    height: object.height ?? object.dimensions?.[1] ?? 0,
    size: 0,
    duration: null,
  };
}

function convertLegacyMediaFormats(
  formats: Record<string, LegacyMediaObject>,
): GifboxGif["media"] {
  const media: GifboxGif["media"] = {};
  const webm = convertLegacyMedia(
    formats.webm ?? formats.tinywebm ?? formats.nanowebm,
  );
  const mp4 = convertLegacyMedia(formats.mp4 ?? formats.tinymp4);
  const gifHigh = convertLegacyMedia(formats.gif ?? formats.gif_high);
  const gifLow = convertLegacyMedia(
    formats.tinygif ?? formats.gif_low ?? formats.nanogif,
  );
  const thumbnail = convertLegacyMedia(
    formats.thumbnail ?? formats.tinygif ?? formats.nanogif ?? formats.preview,
  );
  const poster = convertLegacyMedia(formats.poster ?? formats.preview);

  if (webm) media.webm = webm;
  if (mp4) media.mp4 = mp4;
  if (gifHigh) media.gif_high = gifHigh;
  if (gifLow) media.gif_low = gifLow;
  if (thumbnail) media.thumbnail = thumbnail;
  if (poster) media.poster = poster;

  return media;
}

function convertLegacyGif(gif: LegacyGif): GifboxGif {
  return {
    id: gif.id === undefined ? gif.url : String(gif.id),
    title: gif.title ?? gif.url,
    description: gif.description ?? "",
    url: gif.url,
    tags: [],
    media: convertLegacyMediaFormats(gif.media_formats),
  };
}

function convertLegacyCategory(category: LegacyCategory): GifboxCategory {
  return {
    name: category.title,
    query: category.title,
    emoji: "",
    preview: {
      gif_low: {
        url: category.image,
        width: 0,
        height: 0,
        size: 0,
        duration: null,
      },
    },
  };
}

/**
 * Picker API client. Newer Gifbox exposes /api/stoat/v1 while DawnChat's
 * compatibility service exposes the original flat endpoints; both are used
 * directly against the configured service origin.
 */
export class GifboxApi {
  readonly #origin: string;
  readonly #authHeader: AuthHeader;

  constructor(origin: string, authHeader: AuthHeader) {
    this.#origin = origin.replace(/\/$/, "");
    this.#authHeader = authHeader;
  }

  async #request<T>(
    baseUrl: string,
    path: string,
    params?: Params,
    method: "GET" | "POST" = "GET",
  ): Promise<T> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined) search.set(key, value);
    }

    const [authHeader, authHeaderValue] = this.#authHeader();
    const query = search.toString();
    const response = await fetch(
      `${baseUrl}${path}${query ? `?${query}` : ""}`,
      {
        method,
        credentials: "omit",
        headers: {
          Accept: "application/json",
          [authHeader]: authHeaderValue,
        },
      },
    );

    if (!response.ok) {
      const body = await response.json().catch(() => undefined);
      throw new GifboxError(
        response.status,
        body?.error?.code,
        body?.error?.message ?? body?.detail,
      );
    }

    return response.status === 204 ? (undefined as T) : response.json();
  }

  #pickerRequest<T>(path: string, params?: Params, method?: "GET" | "POST") {
    return this.#request<T>(
      `${this.#origin}/api/stoat/v1`,
      path,
      params,
      method,
    );
  }

  #legacyRequest<T>(path: string, params?: Params) {
    return this.#request<T>(this.#origin, path, params);
  }

  async #withFallback<T>(
    picker: () => Promise<T>,
    legacy: () => Promise<T>,
  ): Promise<T> {
    if (apiModes.get(this.#origin) === "legacy") return legacy();

    try {
      const result = await picker();
      setApiMode(this.#origin, "picker");
      return result;
    } catch (error) {
      if (
        !(error instanceof GifboxError) ||
        !FALLBACK_STATUSES.has(error.status)
      ) {
        throw error;
      }

      const result = await legacy();
      setApiMode(this.#origin, "legacy");
      return result;
    }
  }

  search(query: string, cursor?: string, limit = 20) {
    return this.#withFallback<GifboxPage>(
      () =>
        this.#pickerRequest<GifboxPage>("/search", {
          q: query.trim(),
          limit: String(limit),
          cursor,
        }),
      async () => {
        const page = await this.#legacyRequest<LegacyPage>("/search", {
          // Huma treats an empty required query parameter as missing. Keep
          // whitespace-only searches non-empty while using the trimmed form
          // for normal searches.
          query: query.trim() || query,
          locale: "en_US",
          limit: String(limit),
          position: cursor,
        });

        return {
          results: page.results.map(convertLegacyGif),
          nextCursor: page.next || null,
        };
      },
    );
  }

  featured(cursor?: string, limit = 20) {
    return this.#withFallback<GifboxPage>(
      () =>
        this.#pickerRequest<GifboxPage>("/featured", {
          limit: String(limit),
          cursor,
        }),
      async () => {
        const page = await this.#legacyRequest<LegacyPage>("/trending", {
          locale: "en_US",
          limit: String(limit),
          position: cursor,
        });

        return {
          results: page.results.map(convertLegacyGif),
          nextCursor: page.next || null,
        };
      },
    );
  }

  categories(): Promise<GifboxCategoryList> {
    return this.#withFallback<GifboxCategoryList>(
      async () => {
        const list =
          await this.#pickerRequest<Partial<GifboxCategoryList>>("/categories");

        return {
          categories: list.categories ?? [],
          featured: list.featured ?? null,
        };
      },
      async () => {
        const categories = await this.#legacyRequest<LegacyCategory[]>(
          "/categories",
          { locale: "en_US" },
        );

        return {
          categories: categories.map(convertLegacyCategory),
          featured: null,
        };
      },
    );
  }

  /**
   * Whether this service exposes the newer Gifbox picker API and web UI
   *
   * DawnChat's Tenor-compatible service is API-only. This becomes true once a
   * request has confirmed the newer API shape.
   */
  // eslint-disable-next-line solid/reactivity -- intentionally reactive capability accessor
  supportsWebFeatures() {
    // Reading the revision makes callers reactive to API-shape detection.
    apiModeRevision();
    return apiModes.get(this.#origin) === "picker";
  }

  /**
   * Report that a GIF was sent, counting towards its popularity
   */
  share(id: string) {
    if (apiModes.get(this.#origin) === "legacy") return Promise.resolve();

    return this.#pickerRequest<void>(
      `/gifs/${encodeURIComponent(id)}/share`,
      undefined,
      "POST",
    );
  }
}

/**
 * Pick the best available media for an animated picker preview
 *
 * Videos are preferred as they are much lighter than GIFs
 */
export function gifboxPreviewMedia(
  media: GifboxGif["media"] | undefined,
): { type: "video" | "image"; media: GifboxMedia } | undefined {
  if (!media) return;

  const video = media.mp4 ?? media.webm;
  if (video) return { type: "video", media: video };

  const image =
    media.gif_low ?? media.gif_high ?? media.thumbnail ?? media.poster;
  if (image) return { type: "image", media: image };
}

/**
 * Pick a still preview for a GIF
 */
export function gifboxPosterUrl(media: GifboxGif["media"] | undefined) {
  return (media?.poster ?? media?.thumbnail)?.url;
}

/**
 * Read the Gifbox service URL from the root configuration
 */
export function gifboxServiceUrl(configuration: unknown) {
  const service = (
    configuration as
      | { services?: { gifbox?: string | { enabled?: boolean; url?: string } } }
      | undefined
  )?.services?.gifbox;

  if (typeof service === "string") return service;
  if (service && service.enabled !== false) return service.url;
}

/**
 * Gifbox web app origin
 */
export const GIFBOX_SITE_URL = "https://gifbox.me";

/**
 * Gifbox admin panel origin
 */
export const GIFBOX_ADMIN_URL = "https://admin.gifbox.me";

/**
 * Length of Gifbox post IDs
 */
const GIFBOX_ID_LENGTH = 21;

/**
 * Extract a Gifbox GIF ID from a share page or media URL
 *
 * Handles `gifbox.me/view/<id>[-slug]` and
 * `<sub>.gifbox.me/media/post/<id>/<variant>`, plus the same paths on the
 * configured instance Gifbox origin. The 21-character modern Gifbox ID shape
 * intentionally excludes DawnChat's legacy numeric Tenor IDs.
 *
 * @param url URL to parse
 * @param extraOrigins Additional instance-specific Gifbox service origins
 * @returns GIF ID, if the URL points at a modern Gifbox GIF
 */
export function gifboxIdFromUrl(
  url: string | undefined,
  extraOrigins: readonly (string | undefined)[] = [],
) {
  if (!url) return;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }

  const isPublicGifbox =
    parsed.protocol === "https:" &&
    (parsed.hostname === "gifbox.me" || parsed.hostname.endsWith(".gifbox.me"));
  const isConfiguredGifbox = extraOrigins.some((origin) => {
    if (!origin) return false;

    try {
      const configured = new URL(origin);
      return (
        parsed.protocol === configured.protocol &&
        ((parsed.hostname === configured.hostname &&
          parsed.port === configured.port) ||
          (!configured.port &&
            parsed.hostname.endsWith(`.${configured.hostname}`)))
      );
    } catch {
      return false;
    }
  });

  if (!isPublicGifbox && !isConfiguredGifbox) return;

  const match =
    parsed.pathname.match(/^\/view\/([^/]+)/) ??
    parsed.pathname.match(/^\/media\/post\/([^/]+)\//);
  if (!match) return;

  let id: string;
  try {
    id = decodeURIComponent(match[1]).slice(0, GIFBOX_ID_LENGTH);
  } catch {
    return;
  }

  return /^[\w-]+$/.test(id) && id.length === GIFBOX_ID_LENGTH ? id : undefined;
}

/**
 * Gifbox share page for a GIF
 */
export function gifboxViewUrl(id: string) {
  return `${GIFBOX_SITE_URL}/view/${encodeURIComponent(id)}`;
}

/**
 * Gifbox page that opens the report dialog for a GIF
 */
export function gifboxReportUrl(id: string) {
  return `${GIFBOX_SITE_URL}/view/${encodeURIComponent(id)}?report`;
}

/**
 * Gifbox admin panel page for a GIF
 */
export function gifboxAdminUrl(id: string) {
  return `${GIFBOX_ADMIN_URL}/reports/${encodeURIComponent(id)}`;
}
