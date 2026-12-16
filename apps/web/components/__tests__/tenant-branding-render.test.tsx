import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TenantBrandMark from '../TenantBrandMark';
import TenantBrandFooter from '../TenantBrandFooter';
import { parseBranding } from '@/lib/tenant-branding';
import { APP_NAME } from '@elogbook/shared';

describe('TenantBrandMark', () => {
  it('falls back to the platform mark and name when branding is empty', () => {
    render(<TenantBrandMark branding={parseBranding({})} />);
    expect(screen.getByText('EL')).toBeInTheDocument();
    expect(screen.getByText(APP_NAME)).toBeInTheDocument();
  });

  it('renders a saved https logo and institution display name', () => {
    const { container } = render(
      <TenantBrandMark
        branding={parseBranding({
          logo_url: 'https://cdn.example.com/logo.png',
          institution_name: 'City Hospital',
        })}
      />,
    );
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://cdn.example.com/logo.png');
    expect(screen.getByText('City Hospital')).toBeInTheDocument();
    expect(screen.queryByText('EL')).toBeNull();
  });

  it('uses the platform name when only a logo is configured', () => {
    render(
      <TenantBrandMark
        branding={parseBranding({ logo_url: 'https://cdn.example.com/logo.png' })}
      />,
    );
    expect(screen.getByText(APP_NAME)).toBeInTheDocument();
  });

  it('hides the text label when compact (collapsed sidebar)', () => {
    render(
      <TenantBrandMark compact branding={parseBranding({ institution_name: 'City Hospital' })} />,
    );
    expect(screen.queryByText('City Hospital')).toBeNull();
    expect(screen.getByText('EL')).toBeInTheDocument();
  });

  it('ignores unsafe logo URLs via parseBranding', () => {
    const { container } = render(
      <TenantBrandMark
        branding={parseBranding({
          logo_url: 'javascript:alert(1)',
          institution_name: 'Safe Hospital',
        })}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Safe Hospital')).toBeInTheDocument();
  });
});

describe('TenantBrandFooter', () => {
  it('renders saved footer text', () => {
    render(<TenantBrandFooter branding={parseBranding({ footer_text: 'Powered by City Hospital' })} />);
    expect(screen.getByText('Powered by City Hospital')).toBeInTheDocument();
  });

  it('renders nothing when footer text is empty', () => {
    const { container } = render(<TenantBrandFooter branding={parseBranding({})} />);
    expect(container.firstChild).toBeNull();
  });
});
