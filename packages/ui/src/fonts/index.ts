/**
 * @codesync/ui — Typography & Local Font Stacks
 * Zero CDN dependencies; robust local system and bundled fonts.
 */

export const fontFaceStyles = `
  /* High-legibility local font fallback stack for enterprise developer UI */
  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 400;
    src: local('Inter Regular'), local('Inter-Regular'), local('Segoe UI Variable Text'), local('Segoe UI'), local('SF Pro Text');
    font-display: swap;
  }

  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 500;
    src: local('Inter Medium'), local('Inter-Medium'), local('Segoe UI Variable Display Semibold'), local('Segoe UI Semibold'), local('SF Pro Text Medium');
    font-display: swap;
  }

  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 600;
    src: local('Inter SemiBold'), local('Inter-SemiBold'), local('Segoe UI Semibold'), local('SF Pro Display Semibold');
    font-display: swap;
  }

  @font-face {
    font-family: 'Inter';
    font-style: normal;
    font-weight: 700;
    src: local('Inter Bold'), local('Inter-Bold'), local('Segoe UI Bold'), local('SF Pro Display Bold');
    font-display: swap;
  }

  @font-face {
    font-family: 'JetBrains Mono';
    font-style: normal;
    font-weight: 400;
    src: local('JetBrains Mono'), local('JetBrainsMono-Regular'), local('Cascadia Code'), local('Consolas'), local('SF Mono');
    font-display: swap;
  }

  @font-face {
    font-family: 'JetBrains Mono';
    font-style: normal;
    font-weight: 500;
    src: local('JetBrains Mono Medium'), local('JetBrainsMono-Medium'), local('Cascadia Code'), local('Consolas');
    font-display: swap;
  }
`;
