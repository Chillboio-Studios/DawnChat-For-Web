import { Show } from "solid-js";

import { Trans } from "@lingui/solid/macro";

import {
  gifboxAdminUrl,
  gifboxReportUrl,
  gifboxViewUrl,
} from "@revolt/common/lib/gifbox";
import { useState } from "@revolt/state";

import MdLink from "@material-design-icons/svg/outlined/link.svg?component-solid";
import MdOpenInNew from "@material-design-icons/svg/outlined/open_in_new.svg?component-solid";
import MdReport from "@material-design-icons/svg/outlined/report.svg?component-solid";
import MdShield from "@material-design-icons/svg/outlined/shield.svg?component-solid";

import { ContextMenuButton } from "../ContextMenu";

/**
 * Context menu entries for a Gifbox GIF
 */
export function GifboxContextMenuItems(props: { id: string }) {
  const state = useState();

  return (
    <>
      <ContextMenuButton
        icon={MdOpenInNew}
        onClick={() =>
          window.open(gifboxViewUrl(props.id), "_blank", "noopener")
        }
      >
        <Trans>Open in Gifbox</Trans>
      </ContextMenuButton>
      <ContextMenuButton
        icon={MdLink}
        onClick={() => navigator.clipboard.writeText(gifboxViewUrl(props.id))}
      >
        <Trans>Copy link to GIF</Trans>
      </ContextMenuButton>
      <ContextMenuButton
        icon={MdReport}
        onClick={() =>
          window.open(gifboxReportUrl(props.id), "_blank", "noopener")
        }
        destructive
      >
        <Trans>Report GIF</Trans>
      </ContextMenuButton>
      <Show when={state.settings.getValue("advanced:admin_panel")}>
        <ContextMenuButton
          icon={MdShield}
          onClick={() =>
            window.open(gifboxAdminUrl(props.id), "_blank", "noopener")
          }
        >
          <Trans>Gifbox Admin Panel</Trans>
        </ContextMenuButton>
      </Show>
    </>
  );
}
