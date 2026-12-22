/** The session watch for the components, and how to sign in again. */
import {
  openRenown,
  showPHModal,
  useLoginStatus,
  useRenownLoginMethods,
  useUser,
} from "@powerhousedao/reactor-browser";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createSessionWatch, loginWatch } from "./session.js";

export function useSession() {
  const user = useUser() as { address?: string } | undefined;
  const address = user?.address?.toLowerCase() ?? null;
  const status = useLoginStatus();
  const [ended, setEnded] = useState(false);
  const watch = useRef<ReturnType<typeof createSessionWatch> | null>(null);
  useEffect(() => {
    watch.current ??= createSessionWatch(localStorage, setEnded);
    watch.current.update(address, status);
    return () => watch.current?.stop();
  }, [address, status]);

  const rejected = useSyncExternalStore(
    loginWatch.subscribe,
    loginWatch.isRejected,
  );
  const methods = useRenownLoginMethods();
  // As Connect's own login button: in the page where it can, else at Renown.
  const signIn = useCallback(() => {
    if (methods.length > 0) showPHModal({ type: "login" });
    else openRenown();
  }, [methods]);
  const goOnAsGuest = useCallback(() => watch.current?.goOnAsGuest(), []);

  return {
    address,
    /** `ended`: signed out. `rejected`: the Switchboard refuses the login. */
    problem: ended
      ? ("ended" as const)
      : address && rejected
        ? ("rejected" as const)
        : null,
    signIn,
    goOnAsGuest,
  };
}
