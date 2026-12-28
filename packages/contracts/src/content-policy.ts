export const MAX_PUBLIC_CONTENT_GRAPHEMES = 100_000;
export const MAX_AI_ASSISTED_PUBLIC_GRAPHEMES = 249;

export type DeclaredContentCreationMode = 'human' | 'ai_assisted' | 'ai_generated';
export type PublishableContentLabel = 'Human-authored' | 'AI-assisted';

export interface ContentDeclarationDecision {
  body: string;
  declaredCreationMode: Exclude<DeclaredContentCreationMode, 'ai_generated'>;
  declaredAuthorship: 'human' | 'assisted';
  publicLabel: PublishableContentLabel;
  characterCount: number;
}

interface SegmenterLike {
  segment(input: string): Iterable<unknown>;
}

type SegmenterConstructor = new (
  locales?: string | readonly string[],
  options?: { granularity: 'grapheme' },
) => SegmenterLike;

export function countUserPerceivedCharacters(input: string): number {
  const normalized = input.normalize('NFC').trim();
  const Segmenter = (Intl as unknown as { Segmenter?: SegmenterConstructor }).Segmenter;
  if (!Segmenter) throw new Error('grapheme_segmentation_unavailable');
  return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(normalized)).length;
}

// Only a fresh text declaration can use the under-250 exception. Do not reinterpret
// persisted ai_generated records on review, appeal, publication or credit replay.
export function enforceContentDeclaration(input: {
  body: unknown;
  declaredCreationMode: unknown;
}, source: 'stored' | 'text_submission' = 'stored'): ContentDeclarationDecision {
  if (typeof input.body !== 'string') throw new Error('invalid_post');
  const body = input.body.normalize('NFC').trim();
  if (!body) throw new Error('invalid_post');
  const characterCount = countUserPerceivedCharacters(body);
  if (characterCount > MAX_PUBLIC_CONTENT_GRAPHEMES) throw new Error('invalid_post');
  let mode = input.declaredCreationMode;
  if (mode === 'ai_generated') {
    if (source !== 'text_submission' || characterCount > MAX_AI_ASSISTED_PUBLIC_GRAPHEMES) {
      throw new Error('ai_generated_public_content_blocked');
    }
    // One public AI disclosure category covers both partial and full generation.
    mode = 'ai_assisted';
  }
  if (mode !== 'human' && mode !== 'ai_assisted') {
    throw new Error('invalid_post');
  }

  if (mode === 'ai_assisted' && characterCount > MAX_AI_ASSISTED_PUBLIC_GRAPHEMES) {
    throw new Error('ai_assisted_character_limit_exceeded');
  }
  return {
    body,
    declaredCreationMode: mode,
    declaredAuthorship: mode === 'ai_assisted' ? 'assisted' : 'human',
    publicLabel: mode === 'ai_assisted' ? 'AI-assisted' : 'Human-authored',
    characterCount,
  };
}

export function enforceAdminAllowPublication(input: {
  body: unknown;
  declaredCreationMode: unknown;
  publicLabel?: unknown;
}): ContentDeclarationDecision {
  const declaration = enforceContentDeclaration(input);
  if (input.publicLabel !== undefined && input.publicLabel !== declaration.publicLabel) {
    throw new Error('admin_public_label_declaration_mismatch');
  }
  return declaration;
}
