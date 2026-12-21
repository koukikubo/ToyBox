"use client";

import { useEffect, useState } from "react";
import { ChildEmpty, ChildShell, ChildTitle, RequireChild, ToyGrid } from "@/components/child-shell";
import { ErrorText, Loading } from "@/components/ui";
import { api, errorMessage, type Child, type ListingCard, type Page } from "@/lib/api";

/** C-04 すき（FR-033）。いま見られないおもちゃは出さない */
export default function Favorites() {
  return <RequireChild>{({ child }) => <FavoritesPage child={child} />}</RequireChild>;
}

function FavoritesPage({ child }: { child: Child }) {
  const [items, setItems] = useState<ListingCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Page<ListingCard>>("/v1/favorites?limit=50")
      .then((r) => setItems(r.items))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  return (
    <ChildShell child={child} active="/child/favorites/">
      <ChildTitle>💛 すきな おもちゃ</ChildTitle>
      <ErrorText error={error} />
      {!items ? (
        !error && <Loading />
      ) : items.length === 0 ? (
        <ChildEmpty icon="🤍">「すき に いれる」を おすと、ここに でるよ</ChildEmpty>
      ) : (
        <ToyGrid items={items} />
      )}
    </ChildShell>
  );
}
