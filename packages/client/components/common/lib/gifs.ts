import { MessageEmbed, WebsiteEmbed } from "stoat.js";
import { GIF_PROVIDER_ORIGINS } from "./links";

function matchesOrigin(url: string, origins: readonly string[]) {
  try {
    const parsed = new URL(url);
    return origins.some((provider) => {
      try {
        const providerUrl = new URL(provider);

        // GIF providers commonly serve the media itself from a subdomain
        // (media.tenor.com, media.giphy.com, static*.klipy.com, cdn gifbox
        // hosts) even when the share-page origin is the bare provider domain.
        // Treat subdomains as provider-owned too, while retaining port-aware
        // exact matching for instance-specific/local service origins.
        return (
          parsed.protocol === providerUrl.protocol &&
          ((parsed.hostname === providerUrl.hostname &&
            parsed.port === providerUrl.port) ||
            (!providerUrl.port &&
              parsed.hostname.endsWith(`.${providerUrl.hostname}`)))
        );
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/**
 * Check the giffyness of an embed
 *
 * @param embed MessageEmbed to check for giffyness
 * @param extraOrigins Additional instance-specific GIF provider origins
 * @returns Whether embed is a gif
 */
export function isGif(
  embed: MessageEmbed,
  extraOrigins: readonly (string | undefined)[] = [],
) {
  const providers = [
    ...GIF_PROVIDER_ORIGINS,
    ...extraOrigins.filter((origin): origin is string => !!origin),
  ];

  if (embed.type === "Website") {
    const webEmbed = embed as WebsiteEmbed;
    if (webEmbed.specialContent?.type === "GIF") {
      return true;
    }
    if (!webEmbed.image && !webEmbed.video) {
      return false;
    }
    const chosenURL = webEmbed.originalUrl || webEmbed.url;
    if (chosenURL) {
      return matchesOrigin(chosenURL, providers);
    }
  }

  if (embed.type === "Image" || embed.type === "Video") {
    const embedWithURL = embed as { url?: string };
    if (embedWithURL.url) {
      return matchesOrigin(embedWithURL.url, providers);
    }
  }
  return false;
}
