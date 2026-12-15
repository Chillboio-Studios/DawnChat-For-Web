import {
  For,
  Index,
  JSX,
  Match,
  Setter,
  Show,
  Suspense,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  useContext,
} from "solid-js";

import { Trans, useLingui } from "@lingui/solid/macro";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query";
import { ImageEmbed, VideoEmbed, WebsiteEmbed } from "stoat.js";
import { css } from "styled-system/css";
import { styled } from "styled-system/jsx";

import { useClient } from "@revolt/client";
import { CONFIGURATION, debounce, useDevice } from "@revolt/common";
import {
  GIFBOX_SITE_URL,
  GifboxApi,
  GifboxCategory,
  GifboxCategoryList,
  GifboxPage,
  gifboxIdFromUrl,
  gifboxPosterUrl,
  gifboxPreviewMedia,
} from "@revolt/common/lib/gifbox";
import { KLIPY_API_BASE_URL, KLIPY_URL } from "@revolt/common/lib/links";
import { useInstance } from "@revolt/instance";
import { useState } from "@revolt/state";
import {
  Button,
  CircularProgress,
  IconButton,
  Text,
  TextField,
  typography,
} from "@revolt/ui/components/design";
import { Gif, releaseVideo } from "@revolt/ui/components/utils/GifEmbed";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { CompositionMediaPickerContext } from "./CompositionMediaPicker";

/**
 * Section ID used to persist permanent dismissal of the Gifbox explainer
 */
const GIFBOX_EXPLAINER_DISMISS_KEY = "gifbox-explainer-dismissed";

/**
 * Filter value used to show featured GIFs instead of searching
 */
const FEATURED_FILTER = "trending";

/**
 * Number of GIFs to request per page
 */
const PAGE_SIZE = 30;
const KLIPY_PAGE_SIZE = 24;

/**
 * Tallest a tile may be relative to its width, very tall GIFs get cropped so
 * they don't take over a masonry column
 */
const MAX_TILE_HEIGHT_RATIO = 2;

/**
 * Number of columns in the GIF masonry
 */
const MASONRY_COLUMNS = 2;

/**
 * Space under each tile (4px --gap-sm) as a fraction of a column's width
 * (~190px in the 400px picker), so columns of many short GIFs aren't
 * underestimated
 */
const TILE_GAP_RATIO = 0.02;

type GifProvider = "gifbox" | "klipy";

type KlipyCategory = {
  category: string;
  query: string;
  preview_url: string;
};

type KlipyMedia = {
  url: string;
  width?: number;
  height?: number;
};

type KlipyFileVariant = {
  webm?: KlipyMedia;
  jpg?: KlipyMedia;
};

type KlipyGif = {
  slug?: string;
  title?: string;
  type?: string;
  file?: {
    xs?: KlipyFileVariant;
    sm?: KlipyFileVariant;
    md?: KlipyFileVariant;
    hd?: KlipyFileVariant;
  };
};

type KlipyResponse<T> = {
  result: boolean;
  data: T;
};

/**
 * GIF shown in the picker grid
 */
type PickerGif = {
  /**
   * URL sent as the message
   */
  url: string;
  /**
   * Gifbox GIF ID, used to report shares
   */
  id?: string;
  title?: string;
  /**
   * Still frame shown while the preview loads
   */
  poster?: string;
  preview: {
    type: "video" | "image";
    url: string;
    /**
     * Dimensions, or 0 if unknown
     */
    width: number;
    height: number;
  };
  /**
   * Provider-specific share reporting
   */
  reportShare?: () => void;
};

/**
 * Preview media for a category tile
 */
type TilePreview = { type: "video" | "image"; url: string; poster?: string };

type ScrollerObserver = {
  add: (
    element: Element,
    listener: (entry: IntersectionObserverEntry) => void,
  ) => void;
  remove: (element: Element) => void;
};

/**
 * Observe which elements are near the visible part of a scroller
 */
function createScrollerObserver(root: Element): ScrollerObserver {
  const listeners = new Map<
    Element,
    (entry: IntersectionObserverEntry) => void
  >();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) listeners.get(entry.target)?.(entry);
    },
    // load a bit ahead of time so scrolling doesn't show empty tiles
    { root, rootMargin: "400px 0px" },
  );

  onCleanup(() => observer.disconnect());

  return {
    add(element, listener) {
      listeners.set(element, listener);
      observer.observe(element);
    },
    remove(element) {
      listeners.delete(element);
      observer.unobserve(element);
    },
  };
}

/**
 * Call a function whenever an element comes near the visible part of a scroller
 */
function observeElement(
  observer: ScrollerObserver,
  element: Element,
  listener: (entry: IntersectionObserverEntry) => void,
) {
  observer.add(element, listener);
  onCleanup(() => observer.remove(element));
}

/**
 * Whether a tile should currently have its media loaded
 */
function useTileVisibility(observer: ScrollerObserver) {
  const [visible, setVisible] = createSignal(false);
  const [height, setHeight] = createSignal<number>();

  let element: HTMLElement | undefined;
  onMount(() =>
    observeElement(observer, element!, (entry) => {
      const lastHeight = entry.boundingClientRect.height;
      if (lastHeight) setHeight(lastHeight);
      setVisible(entry.isIntersecting);
    }),
  );

  return {
    ref: (el: HTMLElement) => (element = el),
    visible,
    height,
  };
}

function useGifboxOrigin() {
  const instance = useInstance();
  return instance.gifboxUrl?.trim().replace(/\/$/, "");
}

/**
 * Gifbox client for this instance, authenticated with the user's session
 */
function useGifboxApi() {
  const client = useClient();
  const origin = useGifboxOrigin();

  return origin
    ? new GifboxApi(origin, () => client().authenticationHeader)
    : undefined;
}

export function GifPicker() {
  const { isMobile } = useDevice();
  const { favourites } = useState();
  const { t } = useLingui();
  const [filter, setFilter] = createSignal("");
  const [debouncedFilter, setDebouncedFilter] = createSignal("");
  const [showFavourites, setShowFavourites] = createSignal(false);
  const gifboxOrigin = useGifboxOrigin();
  const [provider, setProvider] = createSignal<GifProvider>(
    gifboxOrigin ? "gifbox" : "klipy",
  );
  const queryClient = useQueryClient();

  const clearFilter = () => {
    setFilter("");
    setDebouncedFilter("");
    setShowFavourites(false);
  };
  const delayedSetFilter = debounce(setDebouncedFilter, 250);
  createEffect(() => {
    delayedSetFilter(filter());
  });

  const debouncedFilterLowercase = () => debouncedFilter().toLowerCase();

  // Clear the search queries on unmount
  onCleanup(() => {
    queryClient.removeQueries({ queryKey: ["gifboxGifs"] });
    queryClient.removeQueries({ queryKey: ["klipyGifs"] });
  });

  return (
    <Stack>
      <Show when={provider() === "gifbox" && gifboxOrigin}>
        <GifboxExplainer />
      </Show>
      <ProviderTabs provider={provider()} onChange={setProvider} />
      <SearchArea>
        <Show when={filter() || showFavourites()}>
          <span
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
            }}
          >
            <IconButton
              variant="standard"
              aria-label="Back to categories"
              onPress={clearFilter}
            >
              <Symbol>arrow_back</Symbol>
            </IconButton>
          </span>
        </Show>
        <Show
          when={!showFavourites()}
          fallback={
            <Text class="title" size="medium">
              <Trans>Favourites</Trans>
            </Text>
          }
        >
          <TextField
            autoFocus={!isMobile}
            variant="outlined"
            placeholder={
              provider() === "klipy" ? "Search KLIPY" : t`Search for GIFs...`
            }
            value={filter()}
            onInput={(e) => setFilter(e.currentTarget.value)}
          />
        </Show>
      </SearchArea>
      <Suspense fallback={<Loader />}>
        <Switch
          fallback={
            <Categories
              provider={provider()}
              setFilter={setFilter}
              setShowFavourites={setShowFavourites}
            />
          }
        >
          <Match when={debouncedFilterLowercase()}>
            <GifSearch
              provider={provider()}
              query={debouncedFilterLowercase()}
            />
          </Match>
          <Match when={showFavourites()}>
            <GifLayout
              data={favourites.gifs().map(
                (gif): PickerGif => ({
                  url: gif.url,
                  id: gifboxIdFromUrl(gif.url, [gifboxOrigin]),
                  preview: {
                    type: gif.image ? "image" : "video",
                    url: gif.preview,
                    width: 0,
                    height: 0,
                  },
                }),
              )}
              showingFavourites={showFavourites()}
            />
          </Match>
        </Switch>
      </Suspense>
    </Stack>
  );
}

const Stack = styled("div", {
  base: {
    minHeight: 0,
    flexGrow: 1,
    display: "flex",
    flexDirection: "column",
    gap: "var(--gap-md)",
  },
});

function ProviderTabs(props: {
  provider: GifProvider;
  onChange: (provider: GifProvider) => void;
}) {
  return (
    <ProviderTabList role="tablist" aria-label="GIF provider">
      <Button
        role="tab"
        aria-selected={props.provider === "gifbox"}
        variant={props.provider === "gifbox" ? "filled" : "outlined"}
        onPress={() => props.onChange("gifbox")}
      >
        Gifbox
      </Button>
      <Button
        role="tab"
        aria-selected={props.provider === "klipy"}
        variant={props.provider === "klipy" ? "filled" : "outlined"}
        onPress={() => props.onChange("klipy")}
      >
        KLIPY
      </Button>
    </ProviderTabList>
  );
}

const ProviderTabList = styled("div", {
  base: {
    display: "flex",
    gap: "var(--gap-sm)",
    paddingInline: "var(--gap-md)",
  },
});

function configuredGifboxPage(path = "") {
  const origin = useGifboxOrigin();
  if (!origin) return undefined;

  try {
    const hostname = new URL(origin).hostname;
    if (hostname === "gifbox.me" || hostname.endsWith(".gifbox.me")) {
      return `${GIFBOX_SITE_URL}${path}`;
    }
  } catch {
    // Fall through and use the configured value verbatim.
  }

  return `${origin.replace(/\/$/, "")}${path}`;
}

/**
 * One-time explainer letting people know GIFs are powered by Gifbox now.
 */
function GifboxExplainer() {
  const state = useState();
  const learnMoreUrl = GIFBOX_SITE_URL;

  // state can briefly be null while the picker is animating out and its reactive scope is being disposed, guard it!
  const dismissed = () =>
    state?.layout.getSectionState(GIFBOX_EXPLAINER_DISMISS_KEY, false) ?? false;

  return (
    <Show when={!dismissed()}>
      <Explainer
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }}
      >
        <Text class="title" size="small">
          <Trans>GIFs are now powered by Gifbox and Klipy</Trans>
        </Text>
        <ExplainerBody>
          <Trans>
            Gifbox and Klipy are free to use and allow you to upload your own
            GIFs for everyone to use.
          </Trans>
        </ExplainerBody>
        <ExplainerActions>
          <Show when={learnMoreUrl}>
            <Button
              variant="text"
              onPress={() =>
                window.open(learnMoreUrl, "_blank", "noopener,noreferrer")
              }
            >
              <Trans>Learn more</Trans>
            </Button>
          </Show>
          <Button
            variant="filled"
            onPress={() =>
              state?.layout.setSectionState(GIFBOX_EXPLAINER_DISMISS_KEY, true)
            }
          >
            <Trans>Got it</Trans>
          </Button>
        </ExplainerActions>
      </Explainer>
    </Show>
  );
}

const Explainer = styled("div", {
  base: {
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    gap: "var(--gap-sm)",

    marginInline: "var(--gap-md)",
    padding: "var(--gap-l)",

    borderRadius: "var(--borderRadius-md)",
    background: "var(--md-sys-color-surface-container-high)",
    color: "var(--md-sys-color-on-surface)",
  },
});

const ExplainerBody = styled("span", {
  base: {
    ...typography.raw({ class: "body", size: "small" }),
    color: "var(--md-sys-color-on-surface-variant)",
  },
});

const ExplainerActions = styled("div", {
  base: {
    display: "flex",
    justifyContent: "end",
    gap: "var(--gap-sm)",
    marginTop: "var(--gap-xs)",
  },
});

const SearchArea = styled("div", {
  base: {
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    gap: "var(--gap-sm)",
    paddingInline: "var(--gap-md)",
    // Size of text field, put here to make favourites title take same height
    minHeight: "54px",

    "& > *:last-child": {
      flexGrow: 1,
    },
  },
});

/**
 * Scrollable region that fills the remaining height of the picker
 * Really wish we just had a Modifier.weight(1f) like on Android
 */
const Scroller = styled("div", {
  base: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingInline: "var(--gap-md)",

    scrollbarWidth: "none",
    "&::-webkit-scrollbar": {
      display: "none",
    },
  },
});

function Loader() {
  return (
    <Centered>
      <CircularProgress />
    </Centered>
  );
}

const Centered = styled("div", {
  base: {
    ...typography.raw({ class: "label" }),
    flexGrow: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "var(--gap-md)",
    padding: "var(--gap-x)",
    textAlign: "center",
    color: "var(--md-sys-color-on-surface-variant)",
  },
});

/**
 * M3-style interactive media surface w/ state layer
 * See https://m3.material.io/foundations/interaction/states/state-layers
 */
const tileInteractive = {
  position: "relative",
  boxSizing: "border-box",

  borderRadius: "var(--borderRadius-md)",
  overflow: "hidden",
  cursor: "pointer",

  backgroundColor: "var(--md-sys-color-surface-container-highest)",

  transition: "transform 200ms cubic-bezier(0.2, 0, 0, 1)",

  "&::after": {
    content: '""',
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    backgroundColor: "transparent",
    transition: "background-color 150ms cubic-bezier(0.2, 0, 0, 1)",
  },

  "&:hover::after": {
    backgroundColor:
      "color-mix(in srgb, 8% var(--md-sys-color-on-surface), transparent)",
  },

  "&:focus-visible": {
    outline: "2px solid var(--md-sys-color-primary)",
    outlineOffset: "2px",
  },

  "&:active": {
    transform: "scale(0.97)",
  },

  "&:active::after": {
    backgroundColor:
      "color-mix(in srgb, 12% var(--md-sys-color-on-surface), transparent)",
  },
} as const;

type CategoryItem =
  | {
      /**
       * Category entry
       */
      t: 0;
      category: GifboxCategory;
    }
  | {
      /**
       * Trending
       */
      t: 1;
    }
  | {
      /**
       * Favourites
       */
      t: 2;
    };

function Categories(props: {
  provider: GifProvider;
  setFilter: Setter<string>;
  setShowFavourites: Setter<boolean>;
}) {
  const gifbox = useGifboxApi();
  const gifboxOrigin = useGifboxOrigin();
  const { favourites } = useState();

  const gifboxCategories = useQuery<GifboxCategoryList>(() => ({
    queryKey: ["gifboxCategories", gifboxOrigin],
    enabled: props.provider === "gifbox" && !!gifbox,
    queryFn: () => gifbox!.categories(),
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }));

  const klipyCategories = useQuery<
    KlipyResponse<{ categories: KlipyCategory[] }>
  >(() => ({
    queryKey: ["klipyGifCategories"],
    enabled: props.provider === "klipy" && Boolean(CONFIGURATION.KLIPY_API_KEY),
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `${KLIPY_API_BASE_URL}/${encodeURIComponent(CONFIGURATION.KLIPY_API_KEY!)}/gifs/categories?locale=en_US`,
        { signal },
      );
      if (!response.ok)
        throw new Error(`KLIPY categories failed: ${response.status}`);
      return response.json();
    },
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  }));

  const categories = createMemo<GifboxCategory[]>(() => {
    if (props.provider === "gifbox") {
      return gifboxCategories.data?.categories ?? [];
    }

    return (klipyCategories.data?.data.categories ?? []).map((category) => ({
      name: category.category,
      query: category.query,
      emoji: "",
      preview: {
        gif_low: {
          url: category.preview_url,
          width: 0,
          height: 0,
          size: 0,
          duration: null,
        },
      },
    }));
  });

  const items = createMemo(
    () =>
      [
        ...(favourites.gifs().length > 0 ? [{ t: 2 }] : []),
        { t: 1 },
        ...categories().map((category) => ({
          t: 0,
          category,
        })),
      ] as CategoryItem[],
  );

  const [scroller, setScroller] = createSignal<HTMLDivElement>();

  return (
    <Show
      when={props.provider === "klipy" ? CONFIGURATION.KLIPY_API_KEY : gifbox}
      fallback={
        props.provider === "klipy" ? (
          <KlipyUnavailable />
        ) : (
          <GifboxUnavailable />
        )
      }
    >
      <Scroller ref={setScroller}>
        <Show when={scroller()}>
          {(root) => {
            const observer = createScrollerObserver(root());

            return (
              <CategoryGrid role="list">
                <For each={items()}>
                  {(item) => {
                    // favourites show the most recent favourite, categories their top
                    // result and the featured tile the top featured GIF
                    const preview = (): TilePreview | undefined => {
                      if (item.t === 2) {
                        const gif = favourites.mostRecentGif();
                        return (
                          gif && {
                            type: gif.image ? "image" : "video",
                            url: gif.preview,
                          }
                        );
                      }

                      const media =
                        item.t === 0
                          ? item.category.preview
                          : props.provider === "gifbox"
                            ? gifboxCategories.data?.featured?.preview
                            : undefined;
                      const best = gifboxPreviewMedia(media);
                      return (
                        best && {
                          type: best.type,
                          url: best.media.url,
                          poster: gifboxPosterUrl(media),
                        }
                      );
                    };

                    return (
                      <Category
                        item={item}
                        setFilter={props.setFilter}
                        setShowFavourites={props.setShowFavourites}
                        preview={preview()}
                        observer={observer}
                      />
                    );
                  }}
                </For>
              </CategoryGrid>
            );
          }}
        </Show>
        <Show when={props.provider === "klipy"}>
          <KlipyAttribution />
        </Show>
      </Scroller>
    </Show>
  );
}

function Category(props: {
  item: CategoryItem;
  setFilter: Setter<string>;
  setShowFavourites: Setter<boolean>;
  preview?: TilePreview;
  observer: ScrollerObserver;
}) {
  // tiles have a fixed aspect ratio, so no need to hold the height
  // eslint-disable-next-line solid/reactivity -- observer never changes
  const tile = useTileVisibility(props.observer);

  return (
    <CategoryBox
      ref={tile.ref}
      trending={props.item.t === 1 && !props.preview}
      role="listitem"
      tabIndex={0}
      onClick={() =>
        props.item.t === 2
          ? props.setShowFavourites(true)
          : props.setFilter(
              props.item.t === 0 ? props.item.category.query : FEATURED_FILTER,
            )
      }
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }}
    >
      <Show when={props.preview}>
        {(preview) => (
          <>
            <Switch>
              <Match when={!tile.visible() && preview().poster}>
                <img
                  class={tileMedia}
                  loading="lazy"
                  alt=""
                  src={preview().poster}
                />
              </Match>
              <Match when={!tile.visible()}>{null}</Match>
              <Match when={preview().type === "video"}>
                <video
                  ref={(el) => onCleanup(() => releaseVideo(el))}
                  class={tileMedia}
                  playsinline
                  loop
                  autoplay
                  muted
                  poster={preview().poster}
                  src={preview().url}
                />
              </Match>
              <Match when={preview().type === "image"}>
                <img
                  class={tileMedia}
                  loading="lazy"
                  alt=""
                  src={preview().url}
                />
              </Match>
            </Switch>
            <Scrim />
          </>
        )}
      </Show>
      <Label>
        <Switch fallback={<Trans>Trending GIFs</Trans>}>
          <Match when={props.item.t === 0}>
            {(props.item as CategoryItem & { t: 0 }).category.name}
          </Match>
          <Match when={props.item.t === 2}>
            <Trans>Favourites</Trans>
          </Match>
        </Switch>
      </Label>
    </CategoryBox>
  );
}

const CategoryGrid = styled("div", {
  base: {
    display: "grid",
    gridTemplateColumns: "repeat(2, 1fr)",
    gap: "var(--gap-sm)",
    paddingBlock: "var(--gap-sm)",
  },
});

const CategoryBox = styled("div", {
  base: {
    ...tileInteractive,

    width: "100%",
    aspectRatio: "16 / 10",

    display: "flex",
    alignItems: "end",
    justifyContent: "start",
    padding: "var(--gap-md)",
  },
  variants: {
    trending: {
      true: {
        background:
          "linear-gradient(135deg, var(--md-sys-color-primary), var(--md-sys-color-tertiary))",
      },
      false: {},
    },
  },
});

/**
 * Animated preview filling a category tile
 */
const tileMedia = css({
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  objectFit: "cover",
  pointerEvents: "none",
});

/**
 * Darkens the bottom of a tile, so the label stays properly readable
 */
const Scrim = styled("div", {
  base: {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    boxShadow: "inset 0 -56px 48px -16px rgba(0, 0, 0, 0.7)",
  },
});

const Label = styled("span", {
  base: {
    ...typography.raw({ class: "title", size: "small" }),
    position: "relative",
    zIndex: 1,
    color: "white",
  },
});

function GifSearch(props: { provider: GifProvider; query: string }) {
  return (
    <Show
      when={props.provider === "klipy"}
      fallback={<GifboxSearch query={props.query} />}
    >
      <KlipySearch query={props.query} />
    </Show>
  );
}

function GifboxSearch(props: { query: string }) {
  const gifbox = useGifboxApi();
  const gifboxOrigin = useGifboxOrigin();

  const search = useInfiniteQuery(() => ({
    queryKey: ["gifboxGifs", gifboxOrigin, props.query],
    enabled: !!gifbox,
    queryFn: ({ pageParam }: { pageParam?: string }): Promise<GifboxPage> =>
      props.query === FEATURED_FILTER
        ? gifbox!.featured(pageParam, PAGE_SIZE)
        : gifbox!.search(props.query, pageParam, PAGE_SIZE),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: GifboxPage) =>
      lastPage.nextCursor ?? undefined,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  }));

  const built = createMemo(() => {
    // start over for every new search or configured service
    void props.query;
    void gifboxOrigin;
    return new Map<string, PickerGif>();
  });

  const gifs = createMemo(() => {
    const cache = built();

    return (
      search.data?.pages
        .flatMap((page) => page.results)
        .flatMap((gif): PickerGif[] => {
          const cacheKey = gif.id || gif.url;
          const cached = cache.get(cacheKey);
          if (cached) return [cached];

          const preview = gifboxPreviewMedia(gif.media);
          if (!preview) return [];

          const entry: PickerGif = {
            url: gif.url,
            id: gif.id || undefined,
            title: gif.title,
            poster: gifboxPosterUrl(gif.media),
            preview: {
              type: preview.type,
              url: preview.media.url,
              width: preview.media.width,
              height: preview.media.height,
            },
          };

          cache.set(cacheKey, entry);
          return [entry];
        }) ?? []
    );
  });

  return (
    <Show when={gifs().length} fallback={<NoGifResults provider="gifbox" />}>
      <GifLayout
        data={gifs()}
        onEndReached={() => {
          if (search.hasNextPage && !search.isFetchingNextPage) {
            void search.fetchNextPage();
          }
        }}
        loadingMore={search.isFetchingNextPage}
      />
    </Show>
  );
}

function KlipySearch(props: { query: string }) {
  const query = () => props.query;
  const isTrending = () => query() === FEATURED_FILTER;

  const search = useInfiniteQuery(() => ({
    queryKey: ["klipyGifs", query()],
    enabled: Boolean(CONFIGURATION.KLIPY_API_KEY),
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({
        page: String(pageParam),
        per_page: String(KLIPY_PAGE_SIZE),
        locale: "us",
        format_filter: "webm,jpg",
        content_filter: "high",
      });
      if (!isTrending()) params.set("q", query());

      const endpoint = isTrending() ? "trending" : "search";
      const response = await fetch(
        `${KLIPY_API_BASE_URL}/${encodeURIComponent(CONFIGURATION.KLIPY_API_KEY!)}/gifs/${endpoint}?${params}`,
        { signal },
      );
      if (!response.ok)
        throw new Error(`KLIPY search failed: ${response.status}`);

      const result = (await response.json()) as KlipyResponse<{
        data: KlipyGif[];
      }>;
      if (!result.result) throw new Error("KLIPY search failed");
      return result;
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.data.data.length === KLIPY_PAGE_SIZE
        ? lastPageParam + 1
        : undefined,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  }));

  const built = createMemo(() => {
    void props.query;
    return new Map<string, PickerGif>();
  });

  const gifs = createMemo(() => {
    const cache = built();

    return (
      search.data?.pages
        .flatMap((page) => page.data.data)
        .flatMap((gif): PickerGif[] => {
          const media =
            gif.file?.sm?.webm ??
            gif.file?.md?.webm ??
            gif.file?.xs?.webm ??
            gif.file?.hd?.webm;
          if (!media) return [];

          const poster =
            gif.file?.sm?.jpg ??
            gif.file?.xs?.jpg ??
            gif.file?.md?.jpg ??
            gif.file?.hd?.jpg;

          const cacheKey = gif.slug ?? media.url;
          const cached = cache.get(cacheKey);
          if (cached) return [cached];

          // Capture the query that surfaced this GIF. The cached tile object
          // must keep reporting that original query even if the input changes
          // before the click handler runs.
          const shareQuery = isTrending() ? "" : query();
          const entry: PickerGif = {
            url: gif.slug
              ? `${KLIPY_URL}/gifs/${encodeURIComponent(gif.slug)}`
              : media.url,
            title: gif.title,
            poster: poster?.url,
            preview: {
              type: "video",
              url: media.url,
              width: media.width ?? poster?.width ?? 0,
              height: media.height ?? poster?.height ?? 0,
            },
            reportShare: gif.slug
              ? () => {
                  void fetch(
                    `${KLIPY_API_BASE_URL}/${encodeURIComponent(CONFIGURATION.KLIPY_API_KEY!)}/gifs/share/${encodeURIComponent(gif.slug!)}`,
                    {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        customer_id: "0",
                        q: shareQuery,
                      }),
                    },
                  ).catch(() => undefined);
                }
              : undefined,
          };

          cache.set(cacheKey, entry);
          return [entry];
        }) ?? []
    );
  });

  return (
    <Show when={CONFIGURATION.KLIPY_API_KEY} fallback={<KlipyUnavailable />}>
      <Show when={gifs().length} fallback={<NoGifResults provider="klipy" />}>
        <GifLayout
          data={gifs()}
          onEndReached={() => {
            if (search.hasNextPage && !search.isFetchingNextPage) {
              void search.fetchNextPage();
            }
          }}
          loadingMore={search.isFetchingNextPage}
          footer={<KlipyAttribution />}
        />
      </Show>
    </Show>
  );
}

function NoGifResults(props: { provider: GifProvider }) {
  const gifbox = useGifboxApi();
  const showUpload = () =>
    props.provider === "gifbox" && (gifbox?.supportsWebFeatures() ?? false);
  const configuredUploadUrl = configuredGifboxPage("/upload");
  const uploadUrl = () => (showUpload() ? configuredUploadUrl : undefined);

  return (
    <Centered
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }}
    >
      <Text class="title" size="small">
        <Show when={props.provider === "gifbox"} fallback="No KLIPY GIFs found">
          <Trans>No GIFs found</Trans>
        </Show>
      </Text>
      <Show when={props.provider === "gifbox"} fallback={<KlipyAttribution />}>
        <Show when={uploadUrl()}>
          {(url) => (
            <>
              <ExplainerBody>
                <Trans>
                  Can't find the perfect GIF? Head to Gifbox and upload your own
                  for everyone to use.
                </Trans>
              </ExplainerBody>
              <ButtonSpacing>
                <Button
                  variant="filled"
                  onPress={() =>
                    window.open(url(), "_blank", "noopener,noreferrer")
                  }
                >
                  <Trans>Upload to Gifbox</Trans>
                </Button>
              </ButtonSpacing>
            </>
          )}
        </Show>
      </Show>
    </Centered>
  );
}

function KlipyUnavailable() {
  return (
    <Centered>
      <Text class="title" size="small">
        KLIPY is not configured
      </Text>
      <ExplainerBody>
        Add the public VITE_KLIPY_API_KEY to the web client environment.
      </ExplainerBody>
      <KlipyAttribution />
    </Centered>
  );
}

function GifboxUnavailable() {
  return (
    <Centered>
      <Text class="title" size="small">
        Gifbox is not configured
      </Text>
      <ExplainerBody>
        This instance did not advertise a Gifbox service in its configuration.
      </ExplainerBody>
    </Centered>
  );
}

function KlipyAttribution() {
  return (
    <KlipyCredit>
      <a href={KLIPY_URL} target="_blank" rel="noopener noreferrer">
        Powered by KLIPY
      </a>
    </KlipyCredit>
  );
}

const KlipyCredit = styled("div", {
  base: {
    paddingBlock: "var(--gap-sm)",
    textAlign: "center",
    ...typography.raw({ class: "label", size: "small" }),
    color: "var(--md-sys-color-on-surface-variant)",

    "& a": {
      color: "inherit",
      textDecoration: "underline",
      textUnderlineOffset: "2px",
    },
  },
});

function GifLayout(props: {
  data: PickerGif[];
  showingFavourites?: boolean;
  /**
   * Called when the end of the list scrolls into view
   */
  onEndReached?: () => void;
  loadingMore?: boolean;
  footer?: JSX.Element;
}) {
  const { onMessage } = useContext(CompositionMediaPickerContext);
  const client = useClient();
  const gifbox = useGifboxApi();

  /**
   * Send a GIF and report the share for popularity ranking
   */
  function sendGif(gif: PickerGif) {
    onMessage(gif.url);
    if (gif.id) gifbox?.share(gif.id).catch(() => {});
    gif.reportShare?.();
  }

  const [scroller, setScroller] = createSignal<HTMLDivElement>();

  const columns = createMemo(() => {
    const columns: PickerGif[][] = Array.from(
      { length: MASONRY_COLUMNS },
      () => [],
    );

    // heights relative to column width, unknown sizes are assumed square
    const heights: number[] = new Array(MASONRY_COLUMNS).fill(0);

    for (const gif of props.data) {
      const ratio =
        gif.preview.width && gif.preview.height
          ? gif.preview.height / gif.preview.width
          : 1;

      const shortest = heights.indexOf(Math.min(...heights));
      columns[shortest].push(gif);
      heights[shortest] +=
        Math.min(ratio, MAX_TILE_HEIGHT_RATIO) + TILE_GAP_RATIO;
    }

    return columns;
  });

  return (
    <Scroller ref={setScroller}>
      <Show when={scroller()}>
        {(root) => {
          const observer = createScrollerObserver(root());

          return (
            <>
              <Masonry role="list">
                <Index each={columns()}>
                  {(column) => (
                    <MasonryColumn>
                      <For each={column()}>
                        {(gif) => {
                          const tile = useTileVisibility(observer);
                          const hasSize = !!(
                            gif.preview.width && gif.preview.height
                          );

                          const embed = new WebsiteEmbed(client(), {
                            original_url: gif.url,
                            ...(gif.preview.type === "image"
                              ? {
                                  image: new ImageEmbed(client(), {
                                    url: gif.preview.url,
                                    width: gif.preview.width,
                                    height: gif.preview.height,
                                    size: "Preview",
                                  }),
                                }
                              : {
                                  video: new VideoEmbed(client(), {
                                    url: gif.preview.url,
                                    width: gif.preview.width,
                                    height: gif.preview.height,
                                  }),
                                }),
                          });

                          return (
                            <GifTile
                              ref={tile.ref}
                              role="listitem"
                              tabIndex={0}
                              title={gif.title}
                              style={
                                hasSize
                                  ? {
                                      "aspect-ratio": `${gif.preview.width} / ${Math.min(
                                        gif.preview.height,
                                        gif.preview.width *
                                          MAX_TILE_HEIGHT_RATIO,
                                      )}`,
                                    }
                                  : {
                                      // only while unloaded, loaded GIFs size themselves
                                      "min-height": tile.visible()
                                        ? undefined
                                        : `${tile.height() ?? 120}px`,
                                    }
                              }
                              onClick={() => sendGif(gif)}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                e.stopImmediatePropagation();
                              }}
                            >
                              <Show
                                when={tile.visible()}
                                fallback={
                                  <Show when={gif.poster}>
                                    <img
                                      loading="lazy"
                                      alt=""
                                      src={gif.poster}
                                    />
                                  </Show>
                                }
                              >
                                <Gif gif={embed} picker poster={gif.poster} />
                              </Show>
                            </GifTile>
                          );
                        }}
                      </For>
                    </MasonryColumn>
                  )}
                </Index>
              </Masonry>
              <Show when={props.onEndReached}>
                <div
                  ref={(el) =>
                    onMount(() =>
                      // eslint-disable-next-line solid/reactivity -- observer callback, read on each intersection
                      observeElement(observer, el, (entry) => {
                        if (entry.isIntersecting) props.onEndReached?.();
                      }),
                    )
                  }
                />
              </Show>
            </>
          );
        }}
      </Show>
      <Show when={props.loadingMore}>
        <Loader />
      </Show>
      <EndOfResults
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }}
      >
        <Switch>
          <Match when={props.showingFavourites}>
            <ExplainerBody>
              <Trans>Click the star on GIFs to stash them here.</Trans>
            </ExplainerBody>
          </Match>
          <Match when={props.footer}>{props.footer}</Match>
          <Match when={true}>
            <GifboxUploadFooter />
          </Match>
        </Switch>
      </EndOfResults>
    </Scroller>
  );
}

function GifboxUploadFooter() {
  const gifbox = useGifboxApi();
  const configuredUploadUrl = configuredGifboxPage("/upload");
  const uploadUrl = () =>
    gifbox?.supportsWebFeatures() ? configuredUploadUrl : undefined;

  return (
    <Show when={uploadUrl()}>
      {(url) => (
        <>
          <ExplainerBody>
            <Trans>Got a better GIF? Share it with everyone on Gifbox.</Trans>
          </ExplainerBody>
          <ButtonSpacing>
            <Button
              variant="text"
              onPress={() =>
                window.open(url(), "_blank", "noopener,noreferrer")
              }
            >
              <Trans>Upload to Gifbox</Trans>
            </Button>
          </ButtonSpacing>
        </>
      )}
    </Show>
  );
}

const ButtonSpacing = styled("div", {
  base: {
    marginTop: "var(--gap-s)",
  },
});

const EndOfResults = styled("div", {
  base: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "var(--gap-sm)",
    paddingBlock: "var(--gap-l)",
    textAlign: "center",
  },
});

/**
 * Masonry of GIF columns — keeps each GIF's natural aspect ratio
 */
const Masonry = styled("div", {
  base: {
    display: "flex",
    alignItems: "start",
    gap: "var(--gap-sm)",
    paddingBlock: "var(--gap-sm)",
  },
});

const MasonryColumn = styled("div", {
  base: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
});

const GifTile = styled("div", {
  base: {
    ...tileInteractive,

    width: "100%",
    marginBottom: "var(--gap-sm)",
    // lets media size itself against the tile width (cqw) below
    containerType: "inline-size",

    "& video, & img": {
      width: "100%",
      height: "100%",
      // caps GIFs without a known size (favourites), keep in sync with
      // MAX_TILE_HEIGHT_RATIO
      maxHeight: "200cqw",
      objectFit: "cover",
      display: "block",
    },
  },
});
