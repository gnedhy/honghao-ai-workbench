import {createRoot} from 'react-dom/client';
import '../styles.css';
import './workManagement.css';
import {WorkManagementWorkbench} from './WorkManagementWorkbench';
import {Toaster} from '../components/Toaster';

createRoot(document.getElementById('root')!).render(<><WorkManagementWorkbench/><Toaster/></>);
