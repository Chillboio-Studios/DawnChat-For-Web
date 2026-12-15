import { Show } from "solid-js";

import { Trans } from "@lingui/solid/macro";

import { useState } from "@revolt/state";
import { Symbol } from "@revolt/ui/components/utils/Symbol";

import { ContextMenu, ContextMenuButton } from "./ContextMenu";

export function EmojiContextMenu(props: { id: string }) {
  const { favourites } = useState();

  return (
    <ContextMenu>
      <ContextMenuButton
        icon={<Symbol fill={!favourites.hasEmoji(props.id)}>star</Symbol>}
        onClick={() => favourites.toggleEmoji(props.id)}
      >
        <Show
          when={favourites.hasEmoji(props.id)}
          fallback={<Trans>Favourite emoji</Trans>}
        >
          <Trans>Unfavourite emoji</Trans>
        </Show>
      </ContextMenuButton>
    </ContextMenu>
  );
}
