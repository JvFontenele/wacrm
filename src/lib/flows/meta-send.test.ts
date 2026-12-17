import { describe, expect, it } from 'vitest'
import { interactiveAsText } from './meta-send'

describe('interactiveAsText', () => {
  it('numbers buttons in order with header and footer', () => {
    expect(
      interactiveAsText({
        kind: 'buttons',
        header: 'Loja',
        body: 'Como posso ajudar?',
        footer: 'Responda com o número',
        buttons: [
          { id: 'a', title: 'Catálogo' },
          { id: 'b', title: 'Atendente' },
        ],
      }),
    ).toBe('*Loja*\n\nComo posso ajudar?\n\n1. Catálogo\n2. Atendente\n\n_Responda com o número_')
  })

  it('flattens list rows across sections', () => {
    expect(
      interactiveAsText({
        kind: 'list',
        body: 'Escolha',
        button_label: 'Ver',
        sections: [
          { rows: [{ id: 'x', title: 'Camisetas' }] },
          { title: 'Outros', rows: [{ id: 'y', title: 'Jeans' }] },
        ],
      }),
    ).toBe('Escolha\n\n1. Camisetas\n2. Jeans')
  })
})
