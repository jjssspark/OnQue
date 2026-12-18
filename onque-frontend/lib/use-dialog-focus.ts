import { useCallback, useEffect, type KeyboardEvent, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 모달 팝업의 키보드 포커스를 다룬다.
 * - 열려 있는 동안 Tab이 팝업 밖(뒤쪽 화면)으로 나가지 않고 안에서 돈다.
 * - 닫히면 열기 전에 포커스가 있던 요소(보통 팝업을 연 버튼)로 돌려준다.
 * 돌려주지 않으면 키보드 사용자는 닫은 뒤 페이지 맨 처음부터 다시 Tab을 눌러야 한다.
 */
export function useDialogFocus(dialogRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => opener?.focus();
  }, []);

  return useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [dialogRef],
  );
}
