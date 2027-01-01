export function panelTransition(
  previous: string | null,
  threadId: string,
  enabled: boolean,
  open: boolean,
  hasClosable: boolean,
) {
  const watching = enabled && open;
  return {
    next: watching && hasClosable ? threadId : null,
    collapse: watching && !hasClosable && previous === threadId,
  };
}
