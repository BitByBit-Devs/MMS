import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { get } from './api';

export interface Me {
  user: { id: string; username: string; display_name: string; person_id: string | null; must_change_password: boolean; totp_enabled: boolean; roles: string[] };
  permissions: string[];
  groupScoped: boolean;
  church: { name?: string; short_name?: string; currency?: string; [k: string]: unknown };
  twoStepAvailable?: boolean;
}
interface Session {
  me: Me | null;
  can: (...perms: string[]) => boolean;
  reload: () => Promise<void>;
  setMe: (m: Me | null) => void;
}
const Ctx = createContext<Session>({ me: null, can: () => false, reload: async () => {}, setMe: () => {} });

export function SessionProvider({ initial, children }: { initial: Me | null; children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(initial);
  useEffect(() => {
    setMe(initial);
  }, [initial]);
  const reload = useCallback(async () => {
    try {
      setMe(await get<Me>('/api/auth/me'));
    } catch {
      setMe(null);
    }
  }, []);
  const can = useCallback((...perms: string[]) => !!me && perms.every((p) => me.permissions.includes(p)), [me]);
  return <Ctx.Provider value={{ me, can, reload, setMe }}>{children}</Ctx.Provider>;
}
export const useSession = () => useContext(Ctx);
