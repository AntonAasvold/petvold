/**
 * The calendar's states in Petvold's way (docs/teknik/designsystem.md): today
 * with a dashed line, the chosen day filled with ink, never by colour alone.
 * The calendar is inside the picker's overlay, out of reach of ::part, so the
 * styles are registered with Vaadin before its elements are defined. Imported
 * by pv-date.ts before @vaadin/date-picker.
 */
import { css, registerStyles } from '@vaadin/vaadin-themable-mixin/register-styles.js';

registerStyles(
  'vaadin-month-calendar',
  css`
    [part~='today']:not([part~='selected'])::after {
      content: '';
      position: absolute;
      inset: 2px;
      border: var(--border-hairline) dashed var(--ink);
      border-radius: var(--radius-sm);
    }
    [part~='today'] {
      font-weight: 600;
    }
    [part~='selected'] {
      font-weight: 600;
    }
  `,
);
