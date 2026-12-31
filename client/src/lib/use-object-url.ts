import { useEffect, useRef, useState } from "react";

export function useObjectUrl() {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string>();
  const current = useRef<string>(undefined);

  useEffect(
    () => () => {
      if (current.current) URL.revokeObjectURL(current.current);
    },
    [],
  );

  function select(next: File | null) {
    if (current.current) URL.revokeObjectURL(current.current);
    current.current = next ? URL.createObjectURL(next) : undefined;
    setFile(next);
    setUrl(current.current);
  }

  return [file, url, select] as const;
}
