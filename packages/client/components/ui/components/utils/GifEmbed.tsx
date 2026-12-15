import { useLingui } from "@lingui/solid/macro";
import {
  JSX,
  Match,
  Show,
  Switch,
  createEffect,
  createSignal,
  onCleanup,
} from "solid-js";
import { css } from "styled-system/css";
import { styled } from "styled-system/jsx";

import type { ImageEmbed, VideoEmbed, WebsiteEmbed } from "stoat.js";

import { MessageContextMenu, useMessage } from "@revolt/app";
import { useModals } from "@revolt/modal";
import { useState } from "@revolt/state";
import { SizedContent } from "@revolt/ui/components/utils";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

export type GifEmbed = {
  type?: string;
  originalUrl?: string;
  url?: string;
  image?: ImageEmbed;
  video?: VideoEmbed;
};

/**
 * Free a video's media player straight away instead of waiting for GC,
 * browsers cap how many can exist at once
 */
export function releaseVideo(video: HTMLVideoElement) {
  try {
    video.pause();
    video.removeAttribute("src");
    video.load();
  } catch {
    // swallow
  }
}

export function Gif(props: {
  gif: GifEmbed;
  picker?: boolean;
  /**
   * Still frame shown while a video loads
   */
  poster?: string;
}) {
  const { openModal } = useModals();
  const { message, reactPicker } = useMessage();
  const { settings } = useState();

  const [isHovering, setIsHovering] = createSignal(false);
  const [videoRef, setVideoRef] = createSignal<HTMLVideoElement | undefined>();

  const image = () =>
    props.gif.image ??
    (props.gif.type === "Image"
      ? (props.gif as unknown as ImageEmbed)
      : undefined);
  const video = () =>
    props.gif.video ??
    (props.gif.type === "Video"
      ? (props.gif as unknown as VideoEmbed)
      : undefined);
  const websiteEmbed = () =>
    props.gif.type === "Website"
      ? (props.gif as unknown as WebsiteEmbed)
      : undefined;

  /**
   * Link to the page the embed came from (not the raw media)
   */
  const pageUrl = () =>
    props.gif.type === "Website"
      ? props.gif.originalUrl || props.gif.url
      : undefined;

  const hoverOnly = () =>
    !props.picker &&
    (settings.getValue("accessibility:autoplay_gif_on_hover") ?? false);

  createEffect(() => {
    const videoElement = videoRef();
    if (!videoElement) return;

    if (hoverOnly()) {
      if (isHovering()) {
        videoElement.play().catch(() => {});
      } else {
        try {
          videoElement.pause();
        } catch {
          // swallow
        }
      }
      return;
    }

    videoElement.play().catch(() => {});
  });

  onCleanup(() => {
    const videoElement = videoRef();
    if (videoElement) releaseVideo(videoElement);
  });

  return (
    <GifFavouriterHolder
      onMouseEnter={() => setIsHovering(true)}
      onMouseLeave={() => setIsHovering(false)}
    >
      <GifFavouriter gif={props.gif} />
      <Switch>
        <Match when={image()}>
          <MaybeSizedContent
            preSized={props.picker}
            width={image()!.width}
            height={image()!.height}
          >
            <img
              src={image()!.url}
              use:floating={{
                contextMenu: () => (
                  <MessageContextMenu
                    message={message}
                    reactPicker={reactPicker}
                    file={image()!}
                    gif={props.gif}
                  />
                ),
              }}
              loading="lazy"
              class={css({ cursor: "pointer" })}
              onClick={() =>
                !props.picker &&
                openModal(
                  websiteEmbed()
                    ? {
                        type: "image_viewer",
                        gif: websiteEmbed(),
                        originalUrl: pageUrl(),
                      }
                    : {
                        type: "image_viewer",
                        gif: image()!,
                        originalUrl: pageUrl(),
                      },
                )
              }
            />
          </MaybeSizedContent>
        </Match>
        <Match when={video()}>
          <MaybeSizedContent
            preSized={props.picker}
            width={video()!.width}
            height={video()!.height}
          >
            <video
              ref={setVideoRef}
              playsinline
              loop
              muted
              autoplay={!hoverOnly()}
              preload="metadata"
              poster={props.poster}
              src={video()!.url}
              use:floating={{
                contextMenu: () => (
                  <MessageContextMenu
                    message={message}
                    reactPicker={reactPicker}
                    file={video()!}
                    gif={props.gif}
                  />
                ),
              }}
              class={css({ cursor: "pointer" })}
              onClick={() =>
                !props.picker &&
                openModal({
                  type: "image_viewer",
                  gif: websiteEmbed() ?? video(),
                  originalUrl: pageUrl(),
                })
              }
            />
          </MaybeSizedContent>
        </Match>
      </Switch>
    </GifFavouriterHolder>
  );
}

function MaybeSizedContent(props: {
  preSized?: boolean;
  children: JSX.Element;
  width: number;
  height: number;
}) {
  return (
    <Show
      when={props.preSized}
      fallback={
        <SizedContent width={props.width} height={props.height}>
          {props.children}
        </SizedContent>
      }
    >
      {props.children}
    </Show>
  );
}

export function GifFavouriter(props: { gif: GifEmbed }) {
  const { favourites } = useState();
  const { t } = useLingui();

  return (
    <Show when={props.gif}>
      {(gif) => (
        <GifFavouriterSpan
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === " " || e.key === "Enter") {
              e.preventDefault();
              favourites.toggleGif(gif());
            }
          }}
          aria-label={
            favourites.hasGif(gif()) ? t`Unfavourite GIF` : t`Favourite GIF`
          }
          onClick={(e) => {
            e.stopPropagation();
            favourites.toggleGif(gif());
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
          }}
        >
          <Symbol fill={favourites.hasGif(gif())}>star</Symbol>
        </GifFavouriterSpan>
      )}
    </Show>
  );
}

const GifFavouriterSpan = styled("span", {
  base: {
    position: "absolute",
    margin: "var(--gap-lg)",
    padding: "var(--gap-sm)",
    backgroundColor: "var(--md-sys-color-surface-container-high)",
    borderRadius: "var(--borderRadius-sm)",
  },
});

export const GifFavouriterHolder = styled("div", {
  base: {
    position: "relative",
    "& > span": {
      display: "none",
    },
    _hover: {
      "& > span": {
        display: "inline-block",
      },
    },
    _focusWithin: {
      "& > span": {
        display: "inline-block",
      },
    },
  },
});
