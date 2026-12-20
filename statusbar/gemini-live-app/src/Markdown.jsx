import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';

function escapeDollarInMath(formula) {
  return formula.replace(/\\\$/g, '\\char36 ');
}

function formatAssistantMath(text) {
  let value = String(text || '').replace(/\$\$\$([\s\S]*?)\$\$\$/g, (_, formula) => `$${escapeDollarInMath(formula.trim())}$`);
  // Convert display delimiters to inline math delimiters. This also works inside
  // Markdown table cells, where adding block-level lines would break the table.
  value = value.replace(/\$\$([\s\S]*?)\$\$/g, (_, formula) => `$${escapeDollarInMath(formula.trim())}$`);
  const mathOrCode = /(`[^`]*`|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|(?<!\\)\$(?:\\.|[^$\\\n])+(?<!\\)\$)/g;
  const commands = /\\(?:sum|prod|int|lim|frac|dfrac|tfrac|sqrt|times|div|cdot)\b/g;
  const fractions = /\\(?:dfrac|tfrac|frac)\s*\{[^{}\n]*\}\s*\{[^{}\n]*\}/g;
  return value.split(mathOrCode).map((part, i) => {
    if (i % 2) {
      if (part.startsWith('$') && part.endsWith('$') && part.length >= 2) {
        return `$${escapeDollarInMath(part.slice(1, -1))}$`;
      }
      if (part.startsWith('\\(') || part.startsWith('\\[')) {
        return escapeDollarInMath(part);
      }
      return part;
    }
    return part.split('\n').map(line => {
      const match = commands.exec(line); commands.lastIndex = 0;
      if (match && !line.includes('$')) {
        const colon = line.lastIndexOf(':', match.index);
        if (colon >= 0) return `${line.slice(0, colon + 1)} $${line.slice(colon + 1).trim()}$`;
      }
      return line.replace(fractions, formula => `$${formula}$`);
    }).join('\n');
  }).join('');
}

const BR_TAG_ONLY = /^\s*<br\s*\/?>\s*$/i;
const BR_TAG_GLOBAL = /<br\s*\/?>/gi;

function replaceBrInChildren(node) {
  if (!node || !Array.isArray(node.children)) return;
  const next = [];
  for (const child of node.children) {
    if (child.type === 'code') {
      next.push(child);
      continue;
    }
    if ((child.type === 'html' || child.type === 'inlineCode') && BR_TAG_ONLY.test(child.value || '')) {
      next.push({ type: 'break' });
      continue;
    }
    if (child.type === 'text' && BR_TAG_GLOBAL.test(child.value || '')) {
      BR_TAG_GLOBAL.lastIndex = 0;
      const parts = child.value.split(BR_TAG_GLOBAL);
      parts.forEach((part, idx) => {
        if (part) next.push({ type: 'text', value: part });
        if (idx < parts.length - 1) next.push({ type: 'break' });
      });
      continue;
    }
    replaceBrInChildren(child);
    next.push(child);
  }
  node.children = next;
}

function remarkBrTags() {
  return tree => {
    replaceBrInChildren(tree);
  };
}

function extractText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node.props && node.props.children != null) return extractText(node.props.children);
  return '';
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function CodeBlock({ children, ...props }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    const raw = extractText(children).replace(/\n$/, '');
    navigator.clipboard?.writeText(raw).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }).catch(() => {});
  };
  return (
    <div className="md-code-block" data-testid="code-block">
      <button
        type="button"
        className={'md-copy-btn' + (copied ? ' copied' : '')}
        data-testid="copy-code"
        onClick={handleCopy}
        aria-label={copied ? 'Code copied' : 'Copy code'}
        title={copied ? 'Copied' : 'Copy code'}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </button>
      <pre {...props}>{children}</pre>
    </div>
  );
}

const markdownComponents = {
  table: ({ node, ...props }) => <div className="md-table-wrap"><table {...props} /></div>,
  pre: ({ node, ...props }) => <CodeBlock {...props} />,
};

export default function Markdown({ text }) {
  return <div className="markdown-content"><ReactMarkdown remarkPlugins={[remarkGfm, remarkMath, remarkBreaks, remarkBrTags]} rehypePlugins={[rehypeKatex]} components={markdownComponents}>{formatAssistantMath(text)}</ReactMarkdown></div>;
}
