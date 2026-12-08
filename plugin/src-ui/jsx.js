/** JSX 运行时：从 DSH 模块表取 React，导出 h 与 Fragment */
import React from 'react';

export const h = React.createElement;
export const Fragment = React.Fragment;