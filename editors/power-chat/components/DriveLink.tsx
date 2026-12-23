/** A document in another drive: a link once Connect has that drive. */
import { useDrives, useLinkProps } from "@powerhousedao/reactor-browser";
import type { ReactNode } from "react";

export function DriveLink({
  driveId,
  documentId,
  children,
}: {
  driveId: string;
  documentId: string;
  children: ReactNode;
}) {
  const drive = useDrives()?.find(({ header }) => header.id === driveId);
  const link = useLinkProps({
    driveSlug: drive?.header.slug || driveId,
    nodeSlug: documentId,
  });
  if (!drive) return null;
  return (
    <a {...link} className="font-semibold underline underline-offset-2">
      {children}
    </a>
  );
}
