// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, test } from 'vitest';

import { useDialogFocus } from './use-dialog-focus';

function Dialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialogFocus(ref);
  return (
    <div ref={ref} role="dialog" aria-modal="true" onKeyDown={onKeyDown}>
      <button type="button" onClick={onClose}>
        닫기
      </button>
      <input aria-label="메시지" />
      <button type="button">전송</button>
    </div>
  );
}

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        방 열기
      </button>
      <button type="button">뒤쪽 버튼</button>
      {open && <Dialog onClose={() => setOpen(false)} />}
    </>
  );
}

afterEach(cleanup);

function openDialog() {
  render(<Page />);
  const opener = screen.getByRole('button', { name: '방 열기' });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

test('마지막 요소에서 Tab을 누르면 팝업 밖이 아니라 첫 요소로 간다', () => {
  openDialog();
  screen.getByRole('button', { name: '전송' }).focus();

  fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

  expect(document.activeElement).toBe(screen.getByRole('button', { name: '닫기' }));
});

test('첫 요소에서 Shift+Tab을 누르면 마지막 요소로 간다', () => {
  openDialog();
  screen.getByRole('button', { name: '닫기' }).focus();

  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });

  expect(document.activeElement).toBe(screen.getByRole('button', { name: '전송' }));
});

test('팝업이 닫히면 열었던 버튼으로 포커스가 돌아간다', () => {
  const opener = openDialog();
  screen.getByRole('textbox', { name: '메시지' }).focus();

  fireEvent.click(screen.getByRole('button', { name: '닫기' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});
