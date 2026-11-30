// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {AdminFunctionCatalog} from './AdminFunctionCatalog';
import {adminFunctions,functionAvailable} from './functionCatalog';
import type {PortfolioCapabilities} from '../../supabase/functions/_shared/portfolioProtocol';

afterEach(cleanup);
const capabilities=(operations:PortfolioCapabilities['operations']):PortfolioCapabilities=>({apiVersion:1,sourceRevision:null,operations});
describe('current administration function navigation',()=>{
  it('does not turn directory read access into a change control',()=>{
    const onNavigate=vi.fn();
    render(<MemoryRouter><AdminFunctionCatalog product="carebase" capabilities={capabilities(['organizations.list'])} onNavigate={onNavigate}/></MemoryRouter>);
    expect(screen.queryByRole('button',{name:'Open Organization access'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Open Organization directory'}));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('organizations');
  });
  it('no longer offers application billing controls: billing belongs to the Hub',()=>{
    for(const id of ['billing','billing-verify','invoices','billing-access','portal','checkout'])expect(adminFunctions.find(item=>item.id===id)).toBeUndefined();
    const access=adminFunctions.find(item=>item.id==='org-access')!;
    expect(functionAvailable(access,'carebase',capabilities([...access.requires]))).toBe(true);
    expect(functionAvailable(access,'breathe',capabilities([...access.requires]))).toBe(false);
  });
  it('lists Healthcare Advisors consultation requests as a control, for Advisors only',()=>{
    const requests=adminFunctions.find(item=>item.id==='inquiries')!;
    expect(functionAvailable(requests,'advisors',capabilities(['capabilities','overview','inquiries.list']))).toBe(true);
    expect(functionAvailable(requests,'carebase',capabilities(['capabilities','overview','inquiries.list']))).toBe(false);
    const onNavigate=vi.fn();
    render(<MemoryRouter><AdminFunctionCatalog product="advisors" capabilities={capabilities(['capabilities','overview','inquiries.list'])} onNavigate={onNavigate}/></MemoryRouter>);
    fireEvent.click(screen.getByRole('button',{name:'Open Consultation requests'}));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('inquiries');
    cleanup();
    render(<MemoryRouter><AdminFunctionCatalog product="intel" capabilities={capabilities(['capabilities','overview','users.list'])} onNavigate={vi.fn()}/></MemoryRouter>);
    expect(screen.queryByText('Consultation requests')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox',{name:'Show unavailable functions for troubleshooting'}));
    expect(within(screen.getByText('Consultation requests').closest('li')!).getByText('Healthcare Advisors only')).toBeTruthy();
  });
  it('distinguishes product scope from missing capabilities on a verified connection',()=>{
    render(<MemoryRouter><AdminFunctionCatalog product="breathe" capabilities={capabilities(['organizations.list'])} onNavigate={vi.fn()}/></MemoryRouter>);
    expect(screen.queryByText('Job stop controls')).toBeNull();
    expect(screen.queryByText('User directory')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox',{name:'Show unavailable functions for troubleshooting'}));
    const scoped=screen.getByText('Job stop controls').closest('li')!;
    expect(within(scoped).getByText('CareBase only')).toBeTruthy();
    expect(within(scoped).queryByText('Not connected for this app')).toBeNull();
    const unavailable=screen.getByText('User directory').closest('li')!;
    expect(within(unavailable).getByText('Not connected for this app')).toBeTruthy();
    expect(screen.getByRole('button',{name:'Open Organization directory'})).toBeTruthy();
  });
  it('offers system health instead of a long list of unusable functions when the connection is unverified',()=>{
    render(<MemoryRouter><AdminFunctionCatalog product="caremetric-emr" capabilities={null} onNavigate={vi.fn()}/></MemoryRouter>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link',{name:'System health'}).getAttribute('href')).toBe('/admin/system');
    expect(screen.queryByText('Organization directory')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('connection is not verified');
  });
  it('searches both names and descriptions and opens only the reviewed workspace',()=>{
    const onNavigate=vi.fn();
    render(<MemoryRouter><AdminFunctionCatalog product="carebase" capabilities={capabilities(['operations.jobs.list','operations.config.v1'])} onNavigate={onNavigate}/></MemoryRouter>);
    fireEvent.change(screen.getByRole('searchbox'),{target:{value:'job stop'}});
    expect(screen.queryByText('Organization directory')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Open Job stop controls'}));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('jobs');
  });
});
