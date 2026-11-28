import { useMe } from "@nakul/ui";

/** Les permissions viennent du serveur (rôle de personnel) ; l'interface ne fait que masquer ce que le serveur refuserait. */
export function useCan() {
  const me = useMe();
  const set = new Set(me.data?.permissions ?? []);
  return (p: string) => set.has(p);
}
