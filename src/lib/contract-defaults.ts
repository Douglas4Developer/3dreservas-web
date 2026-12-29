import { DEFAULT_CONTRACT_CLAUSES, DEFAULT_CONTRACT_INTRO } from '../../supabase/functions/_shared/contract-clauses'
import type { ContractTermsJson } from '../types/database'

export { DEFAULT_CONTRACT_CLAUSES, DEFAULT_CONTRACT_INTRO }

export const DEFAULT_LESSOR_NAME = 'Douglas Soares de Souza Ferreira'
export const DEFAULT_LESSOR_DOCUMENT = '708.321.121-35'
export const DEFAULT_LESSOR_ADDRESS = 'Estrada 114 QD3 LT 13, Chácara São Joaquim, Goiânia - GO'
export const DEFAULT_FORUM_CITY = 'Goiânia - GO'

export const DEFAULT_CONTRACT_TITLE = 'CONTRATO DE LOCAÇÃO DE ESPAÇO PARA EVENTOS – 3DEventos'

export const DEFAULT_CONTRACT_TERMS: ContractTermsJson = {
  contract_title: DEFAULT_CONTRACT_TITLE,
  intro_text: DEFAULT_CONTRACT_INTRO,
  show_default_clauses: false,
  custom_clauses: DEFAULT_CONTRACT_CLAUSES,
}

export function cloneDefaultContractTerms(): ContractTermsJson {
  return {
    ...DEFAULT_CONTRACT_TERMS,
    custom_clauses: DEFAULT_CONTRACT_CLAUSES.map((clause) => ({ ...clause })),
  }
}


export function buildContractTermsPlainText(terms: ContractTermsJson = cloneDefaultContractTerms()) {
  const clauses = terms.custom_clauses?.length ? terms.custom_clauses : DEFAULT_CONTRACT_CLAUSES

  return [
    terms.contract_title || DEFAULT_CONTRACT_TITLE,
    terms.intro_text || DEFAULT_CONTRACT_INTRO,
    ...clauses.map((clause) => `${clause.title}\n${clause.body}`),
    `Foro eleito: ${DEFAULT_FORUM_CITY}.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function buildContractTermsHtmlFragment(terms: ContractTermsJson = cloneDefaultContractTerms()) {
  const clauses = terms.custom_clauses?.length ? terms.custom_clauses : DEFAULT_CONTRACT_CLAUSES
  const escape = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')

  const paragraphs = (value: string) =>
    value
      .split(/\n{2,}/g)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
      .map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, '<br />')}</p>`)
      .join('')

  return `
    <style>
      .contract-generated-document{font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:12px;line-height:1.55;}
      .contract-generated-document h1{text-align:center;font-size:18px;margin:0 0 18px;text-transform:uppercase;}
      .contract-generated-document h2{font-size:14px;margin:18px 0 8px;text-transform:uppercase;page-break-after:avoid;}
      .contract-generated-document p{margin:0 0 8px;text-align:justify;}
      .contract-generated-document section{margin-bottom:14px;page-break-inside:auto;break-inside:auto;}
    </style>
    <article class="contract-generated-document">
      <h1>${escape(terms.contract_title || DEFAULT_CONTRACT_TITLE)}</h1>
      <p>${escape(terms.intro_text || DEFAULT_CONTRACT_INTRO)}</p>
      ${clauses.map((clause) => `<section><h2>${escape(clause.title)}</h2>${paragraphs(clause.body)}</section>`).join('')}
      <p><strong>Foro eleito:</strong> ${escape(DEFAULT_FORUM_CITY)}.</p>
    </article>
  `
}
