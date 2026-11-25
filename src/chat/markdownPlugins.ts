import type {} from 'remark-parse';
import type {Options} from 'react-markdown';
import {gfmFromMarkdown} from 'mdast-util-gfm';
import {gfm} from 'micromark-extension-gfm';

// Reading only: reuse remark-gfm's parsers without loading its Markdown serializer.
export const markdownPlugins:NonNullable<Options['remarkPlugins']>=[function(){
  const data=this.data();
  (data.micromarkExtensions??=[]).push(gfm());
  (data.fromMarkdownExtensions??=[]).push(gfmFromMarkdown());
}];
