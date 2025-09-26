import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, updateProfile, signInAnonymously } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, collection, onSnapshot, addDoc, doc, updateDoc, deleteDoc, getDocs, query, where, getDoc, setDoc, writeBatch } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const appId = typeof __app_id !== 'undefined' ? __app_id : 'phoenix-holiday-tracker';
const firebaseConfig = typeof __firebase_config !== 'undefined' 
    ? JSON.parse(__firebase_config)
    : {
        apiKey: "AIzaSyANCmk4VOa736UAACY9d4Cr9GllEVxx_Hk",
        authDomain: "phoenix-holiday-tracker.firebaseapp.com",
        projectId: "phoenix-holiday-tracker",
        storageBucket: "phoenix-holiday-tracker.appspot.com",
        messagingSenderId: "947484878266",
        appId: "1:947484878266:web:ae0934571c1d1080d4e983"
    };
    
const DEFAULT_ADMIN_ID = "rpVt1Zje8YclXmIJHTGzcYqFAIg1";

let app, auth, db;
try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
} catch (error) {
    console.error("Firebase initialization failed.", error);
    document.getElementById('login-view').innerHTML = `<div class="card w-full max-w-sm p-8 text-center"><h2 class="text-2xl font-bold mb-4">Error</h2><p class="text-red-500">Could not connect to the database. Please check your connection or try again later.</p></div>`;
}

const App = {
    state: { 
        employees: [], 
        publicEmployees: [], 
        holidays: [], 
        publicHolidays: [],
        leaveTypes: [
            { id: 'default-vacation', name: 'Vacation', color: '#3b82f6' },
            { id: 'default-sick', name: 'Sick Leave', color: '#f43f5e' },
            { id: 'default-personal', name: 'Personal', color: '#8b5cf6' },
            { id: 'default-half-day', name: 'Half Day', color: '#f59e0b' },
        ],
        settings: { theme: 'light', accentColor: 'indigo', logos: { light: '', dark: '' }, profilePicture: '' }, 
        notifications: [], 
        unreadNotifications: false, 
        currentView: 'dashboard', 
        calendarDate: new Date(), 
        filters: { leaveType: 'all', status: 'all', month: 'all', timePeriod: 'all', employeeRole: 'all', holidayRole: 'all' },
        user: null,
        initialDataLoaded: false,
        currentVersion: '2.8.9',
        pagination: {
            currentPage: 1,
            itemsPerPage: 10,
            totalPages: 1,
        },
        onLeaveView: 'expanded',
        selectedEmployees: [],
        selectedPublicEmployee: null,
        selectedHolidays: [],
    },
    elements: {},
    accentColors: {
        indigo: { main: '#4f46e5', hover: '#4338ca', rgb: '79, 70, 229' },
        green: { main: '#22c55e', hover: '#16a34a', rgb: '34, 197, 94' },
        blue: { main: '#3b82f6', hover: '#2563eb', rgb: '59, 130, 246' },
        pink: { main: '#ec4899', hover: '#db2777', rgb: '236, 72, 153' },
        orange: { main: '#f97316', hover: '#ea580c', rgb: '249, 115, 22' },
    },
    
    async init() {
        this.cacheElements();
        lucide.createIcons();
        this.populateMonthFilter();
        this.setupEventListeners();
        
        onAuthStateChanged(auth, async (user) => {
            if (user && !user.isAnonymous) {
                this.state.user = user;
                this.elements.loginView.classList.add('hidden');
                this.elements.appView.classList.remove('hidden');
                await this.loadUserSettings();
                this.setupFirebaseListeners();
                this.switchView('dashboard');
                this.checkVersion();
            } else {
                this.state.user = null;
                this.elements.loginView.classList.remove('hidden');
                this.elements.appView.classList.add('hidden');
                this.detachFirebaseListeners();
            }
        });
    },

    unsubscribers: [], 
    setupFirebaseListeners() {
        this.detachFirebaseListeners();
        if (!this.state.user || !this.state.user.uid) return;
        
        let loadedCollections = 0;
        const totalCollections = 3; 

        const onInitialLoad = () => {
            loadedCollections++;
            if (loadedCollections >= totalCollections) {
                this.state.initialDataLoaded = true;
                this.generateDailyNotifications();
                this.render(); 
            }
        };

        const handleSnapshot = (snapshot, stateKey) => {
            this.state[stateKey] = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            if (!this.state.initialDataLoaded) onInitialLoad();
            else this.render();
        };
        
        const userId = this.state.user.uid;
        const userBasePath = `artifacts/${appId}/users/${userId}`;
        
        const employeesCollection = collection(db, `${userBasePath}/employees`);
        const holidaysCollection = collection(db, `${userBasePath}/holidays`);
        const publicHolidaysCollection = collection(db, `${userBasePath}/publicHolidays`);

        const unsubEmployees = onSnapshot(employeesCollection, (snap) => handleSnapshot(snap, 'employees'), (error) => console.error("Error fetching employees:", error));
        const unsubHolidays = onSnapshot(holidaysCollection, (snap) => handleSnapshot(snap, 'holidays'), (error) => console.error("Error fetching holidays:", error));
        const unsubPublicHolidays = onSnapshot(publicHolidaysCollection, (snap) => {
            this.state.publicHolidays = snap.docs.map(doc => ({ id: doc.id, ...doc.data(), archived: doc.data().archived || false }));
            if (!this.state.initialDataLoaded) onInitialLoad();
            else this.render();
        }, (error) => console.error("Error fetching public holidays:", error));
        
        this.unsubscribers = [unsubEmployees, unsubHolidays, unsubPublicHolidays];
    },

    detachFirebaseListeners() {
        this.unsubscribers.forEach(unsub => unsub());
        this.unsubscribers = [];
    },

    _getCollectionRef(collectionName) {
        if (!this.state.user || !this.state.user.uid) {
            console.error("User not authenticated for Firestore operation.");
            return null;
        }
        const userId = this.state.user.uid;
        const userBasePath = `artifacts/${appId}/users/${userId}`;
        return collection(db, `${userBasePath}/${collectionName}`);
    },

    _getPublicCollectionRef(collectionName) {
        const userBasePath = `artifacts/${appId}/public/data`;
        return collection(db, `${userBasePath}/${collectionName}`);
    },
    
    _getSettingsDocRef() {
        if (!this.state.user || !this.state.user.uid) return null;
        const userId = this.state.user.uid;
        const userBasePath = `artifacts/${appId}/users/${userId}`;
        return doc(db, `${userBasePath}/settings/userSettings`);
    },

    async loadUserSettings() {
        const settingsDocRef = this._getSettingsDocRef();
        if (!settingsDocRef) return;

        try {
            const docSnap = await getDoc(settingsDocRef);
            if (docSnap.exists()) {
                this.state.settings = { ...this.state.settings, ...docSnap.data() };
            } else {
                await setDoc(settingsDocRef, this.state.settings);
            }
        } catch (error) {
            console.error("Error loading user settings:", error);
        }
        this.applyTheme();
        this.renderAdminProfile();
    },

    async saveUserSettings() {
        const settingsDocRef = this._getSettingsDocRef();
        if (!settingsDocRef) return;
        try {
            await setDoc(settingsDocRef, this.state.settings, { merge: true });
        } catch (error) {
            console.error("Error saving user settings:", error);
        }
    },

    cacheElements() {
        this.elements = {
            html: document.documentElement,
            appView: document.getElementById('app'),
            loginView: document.getElementById('login-view'),
            loginForm: document.getElementById('login-form'),
            loginError: document.getElementById('login-error'),
            logoutBtn: document.getElementById('logout-btn'),
            pageTitle: document.getElementById('page-title'),
            dynamicHeader: {
                container: document.getElementById('dynamic-header-container'),
                header: document.getElementById('dynamic-header'),
                dateDisplay: document.getElementById('current-date-display'),
                avatar: document.getElementById('dashboard-admin-avatar'),
            },
            themeToggleBtn: document.getElementById('theme-toggle-btn'),
            themeIcon: document.getElementById('theme-icon'),
            themeToggle: document.getElementById('theme-toggle'),
            themeLabel: document.getElementById('theme-label'),
            views: document.querySelectorAll('.view'),
            statsCards: document.getElementById('stats-cards'),
            nav: { 
                list: document.getElementById('nav-list'),
            },
            mobileNav: {
                list: document.getElementById('mobile-nav-list'),
            },
            buttons: {
                addLeave: document.getElementById('add-leave-btn'),
                addEmployee: document.getElementById('add-employee-btn'),
                cancelHoliday: document.getElementById('cancel-holiday-btn'),
                cancelEmployee: document.getElementById('cancel-employee-btn'),
                closeEmployeeDetails: document.getElementById('close-employee-details-btn'),
                addLeaveForEmployee: document.getElementById('add-leave-for-employee-btn'),
                prevMonth: document.getElementById('prev-month-btn'),
                nextMonth: document.getElementById('next-month-btn'),
                viewAllUpcoming: document.getElementById('view-all-upcoming'),
                viewAllPublicHolidays: document.getElementById('view-all-public-holidays-btn'),
                closeAllPublicHolidays: document.getElementById('close-all-public-holidays-btn'),
                addPublicHolidayManual: document.getElementById('add-public-holiday-manual-btn'),
                closeCalendarDayModal: document.getElementById('close-calendar-day-modal-btn'),
            },
            publicRequest: {
                modal: document.getElementById('public-request-modal'),
                form: document.getElementById('public-request-form'),
                showBtn: document.getElementById('show-public-request-btn'),
                btnText: document.getElementById('public-request-btn-text'),
                loader: document.getElementById('public-request-loader'),
                cancelBtn: document.getElementById('cancel-public-request-btn'),
                employeeSearch: document.getElementById('public-employee-search-input'),
                employeeList: document.getElementById('public-employee-selection-list'),
                selectedTagContainer: document.getElementById('public-selected-employee-tag-container'),
                selectedTag: document.getElementById('public-selected-employee-tag'),
                leaveType: document.getElementById('public-leave-type'),
                startDate: document.getElementById('public-start-date'),
                endDate: document.getElementById('public-end-date'),
                endDateContainer: document.getElementById('public-end-date-container'),
                dateError: document.getElementById('public-date-error'),
                destination: document.getElementById('public-destination'),
                notes: document.getElementById('public-leave-notes'),
            },
            holidayModal: document.getElementById('holiday-modal'),
            holidayModalTitle: document.getElementById('holiday-modal-title'),
            holidayForm: document.getElementById('holiday-form'),
            employeeModal: document.getElementById('employee-modal'),
            employeeModalTitle: document.getElementById('employee-modal-title'),
            employeeForm: document.getElementById('employee-form'),
            employeeDetailsModal: document.getElementById('employee-details-modal'),
            employeeDetailsContent: document.getElementById('employee-details-content'),
            confirmModal: document.getElementById('confirm-modal'),
            publicHolidayModal: document.getElementById('public-holiday-modal'),
            publicHolidayModalTitle: document.getElementById('public-holiday-modal-title'),
            publicHolidayForm: document.getElementById('public-holiday-form'),
            allPublicHolidaysModal: document.getElementById('all-public-holidays-modal'),
            allPublicHolidaysList: document.getElementById('all-public-holidays-list'),
            calendarDayModal: document.getElementById('calendar-day-modal'),
            calendarDayModalTitle: document.getElementById('calendar-day-modal-title'),
            calendarDayModalContent: document.getElementById('calendar-day-modal-content'),
            cancelPublicHolidayBtn: document.getElementById('cancel-public-holiday-btn'),
            notesModal: {
                modal: document.getElementById('notes-modal'),
                content: document.getElementById('notes-modal-content'),
                closeBtn: document.getElementById('close-notes-modal-btn'),
            },
            importModal: document.getElementById('import-modal'),
            importResults: document.getElementById('import-results'),
            closeImportModalBtn: document.getElementById('close-import-modal-btn'),
            changelogModal: document.getElementById('changelog-modal'),
            closeChangelogBtn: document.getElementById('close-changelog-btn'),
            toast: { container: document.getElementById('toast-notification'), message: document.getElementById('toast-message') },
            notifications: { btn: document.getElementById('notification-btn'), dot: document.getElementById('notification-dot'), panel: document.getElementById('notification-panel'), list: document.getElementById('notification-list') },
            lists: { pending: document.getElementById('pending-requests-list'), allHolidays: document.getElementById('all-holidays-list'), allHolidaysCards: document.getElementById('all-holidays-cards'), employees: document.getElementById('employee-list'), onApproach: document.getElementById('on-approach-list'), upcomingBirthdays: document.getElementById('upcoming-birthdays-list'), publicHolidays: document.getElementById('public-holidays-list'), upcomingPublicHolidays: document.getElementById('upcoming-public-holidays-list'), upcomingHolidays: document.getElementById('upcoming-holidays-list') },
            calendarGrid: document.getElementById('calendar-grid'),
            calendarMonthYear: document.getElementById('calendar-month-year'),
            filters: { 
                globalSearch: document.getElementById('global-search'), 
                search: document.getElementById('search-employee'), 
                month: document.getElementById('filter-month'), 
                leaveType: document.getElementById('filter-leave-type'), 
                status: document.getElementById('filter-status'),
                role: document.getElementById('filter-role'),
                clearBtn: document.getElementById('clear-filters-btn'),
                searchEmployees: document.getElementById('search-employees'),
                employeeRoleToggles: document.getElementById('employee-role-toggles'),
                holidaysQuickStats: document.getElementById('holidays-quick-stats'),
            },
            bulkActions: {
                bar: document.getElementById('bulk-action-bar'),
                count: document.getElementById('bulk-action-count'),
                approveBtn: document.getElementById('bulk-approve-btn'),
                denyBtn: document.getElementById('bulk-deny-btn'),
                selectAllCheckbox: document.getElementById('select-all-holidays-checkbox'),
            },
            metrics: { onLeave: document.getElementById('metric-on-leave'), upcoming: document.getElementById('metric-upcoming'), pending: document.getElementById('metric-pending'), employees: document.getElementById('metric-employees'), },
            dateError: document.getElementById('date-error'),
            settings: { 
                accentColorPicker: document.getElementById('accent-color-picker'),
                lightLogoUpload: document.getElementById('light-logo-upload'),
                darkLogoUpload: document.getElementById('dark-logo-upload'),
                logoDisplay: document.getElementById('logo-display'),
                mobileLogoDisplay: document.getElementById('mobile-logo-display'),
                loginLogoDisplay: document.getElementById('login-logo-display'),
                importEmployeesBtn: document.getElementById('import-employees-btn'),
                importEmployeesInput: document.getElementById('import-employees-input'),
                exportEmployeesBtn: document.getElementById('export-employees-btn'),
                exportHolidaysBtn: document.getElementById('export-holidays-btn'),
                fetchPublicHolidaysBtn: document.getElementById('fetch-public-holidays-btn'),
                syncPublicEmployeesBtn: document.getElementById('sync-public-employees-btn'),
                adminProfileForm: document.getElementById('admin-profile-form'),
                userDisplayName: document.getElementById('user-display-name'),
                userProfilePicture: document.getElementById('user-profile-picture'),
            },
            holidayFormInputs: {
                employeeSearch: document.getElementById('employee-search-input'),
                employeeList: document.getElementById('employee-selection-list'),
                selectedTagsContainer: document.getElementById('selected-employees-tags-container'),
                selectedTags: document.getElementById('selected-employees-tags'),
                startDate: document.getElementById('start-date'),
                endDate: document.getElementById('end-date'),
                endDateContainer: document.getElementById('end-date-container'),
                leaveType: document.getElementById('leave-type'),
                leaveNotes: document.getElementById('leave-notes'),
                destination: document.getElementById('destination'),
                preApprovedToggle: document.getElementById('pre-approved-toggle'),
                collisionWarning: document.getElementById('collision-warning'),
                collisionText: document.getElementById('collision-text'),
            },
            pagination: {
                controls: document.getElementById('pagination-controls'),
                prevBtn: document.getElementById('prev-page-btn'),
                nextBtn: document.getElementById('next-page-btn'),
                pageInfo: document.getElementById('page-info'),
            },
            dashboard: {
                onLeaveViewToggles: document.getElementById('on-leave-view-toggles'),
            }
        };
    },
    
    setupEventListeners() {
        this.elements.loginForm.addEventListener('submit', e => this.handleLogin(e));
        this.elements.logoutBtn.addEventListener('click', () => signOut(auth));
        
        const handleNavClick = (e) => {
            const link = e.target.closest('a');
            if (link) {
                e.preventDefault();
                const viewId = link.id.replace('nav-', '').replace('mobile-', '');
                if (viewId === 'all-holidays') this.clearAllHolidaysFilters();
                this.switchView(viewId);
            }
        };
        this.elements.nav.list.parentElement.addEventListener('click', handleNavClick);
        this.elements.mobileNav.list.addEventListener('click', handleNavClick);

        this.elements.statsCards.addEventListener('click', e => this.handleStatsCardClick(e));

        this.elements.themeToggleBtn.addEventListener('click', () => this.toggleTheme());
        this.elements.themeToggle.addEventListener('change', () => this.toggleTheme());
        this.elements.buttons.addLeave.addEventListener('click', () => this.openHolidayModal());
        this.elements.buttons.cancelHoliday.addEventListener('click', () => this.closeModal(this.elements.holidayModal));
        this.elements.buttons.cancelEmployee.addEventListener('click', () => this.closeModal(this.elements.employeeModal));
        this.elements.buttons.closeEmployeeDetails.addEventListener('click', () => this.closeModal(this.elements.employeeDetailsModal));
        this.elements.holidayForm.addEventListener('submit', e => this.handleHolidayFormSubmit(e));
        this.elements.employeeForm.addEventListener('submit', e => this.handleEmployeeFormSubmit(e));
        this.elements.buttons.prevMonth.addEventListener('click', () => { this.state.calendarDate.setMonth(this.state.calendarDate.getMonth() - 1); this.renderCalendar(); });
        this.elements.buttons.nextMonth.addEventListener('click', () => { this.state.calendarDate.setMonth(this.state.calendarDate.getMonth() + 1); this.renderCalendar(); });
        
        this.elements.filters.month.addEventListener('change', e => { this.state.filters.month = e.target.value; this.renderAllHolidaysView(); });
        this.elements.filters.leaveType.addEventListener('change', e => { this.state.filters.leaveType = e.target.value; this.renderAllHolidaysView(); });
        this.elements.filters.status.addEventListener('change', e => { this.state.filters.status = e.target.value; this.renderAllHolidaysView(); });
        this.elements.filters.role.addEventListener('change', e => { this.state.filters.holidayRole = e.target.value; this.renderAllHolidaysView(); });
        this.elements.filters.clearBtn.addEventListener('click', () => this.clearAllHolidaysFilters());
        this.elements.filters.search.addEventListener('input', () => this.renderAllHolidaysView());
        this.elements.filters.globalSearch.addEventListener('input', e => this.handleGlobalSearch(e));
        this.elements.filters.searchEmployees.addEventListener('input', () => this.renderEmployeeList());
        this.elements.filters.employeeRoleToggles.addEventListener('click', e => this.handleEmployeeRoleToggle(e));
        
        this.elements.settings.accentColorPicker.addEventListener('click', e => {
            const swatch = e.target.closest('.color-swatch');
            if(swatch) {
                this.state.settings.accentColor = swatch.dataset.color;
                this.applyAccentColor();
                this.renderAccentColorPicker();
                this.saveUserSettings();
            }
        });
        this.elements.settings.lightLogoUpload.addEventListener('change', e => this.handleLogoUpload(e, 'light'));
        this.elements.settings.darkLogoUpload.addEventListener('change', e => this.handleLogoUpload(e, 'dark'));
        this.elements.settings.fetchPublicHolidaysBtn.addEventListener('click', () => this.fetchPublicHolidays());
        this.elements.settings.importEmployeesBtn.addEventListener('click', () => this.elements.settings.importEmployeesInput.click());
        this.elements.settings.importEmployeesInput.addEventListener('change', e => this.handleEmployeeImport(e));
        this.elements.closeImportModalBtn.addEventListener('click', () => this.closeModal(this.elements.importModal));
        this.elements.settings.exportEmployeesBtn.addEventListener('click', () => this.exportToCsv('phoenix_homes_employees.csv', ['ID', 'Name', 'Role', 'JoiningDate', 'DOB', 'Allowance'], this.state.employees.map(a => [a.id, a.name, a.role, a.joiningDate, a.dob, a.allowance])));
        this.elements.settings.exportHolidaysBtn.addEventListener('click', () => this.exportToCsv('phoenix_homes_holidays.csv', ['ID', 'EmployeeName', 'LeaveType', 'StartDate', 'EndDate', 'Status', 'DurationDays', 'Destination'], this.state.holidays.map(h => [h.id, this.getEmployeeName(h.employeeId), h.leaveType, h.startDate, h.endDate, h.status, this.getLeaveDuration(h.startDate, h.endDate), h.destination || ''])));
        this.elements.settings.syncPublicEmployeesBtn.addEventListener('click', () => this.syncPublicEmployeeList());
        
        this.elements.notifications.btn.addEventListener('click', () => this.toggleNotificationPanel());
        this.elements.settings.adminProfileForm.addEventListener('submit', e => this.handleAdminProfileSubmit(e));

        this.elements.holidayFormInputs.employeeSearch.addEventListener('input', () => this.renderEmployeeSelectionList());
        this.elements.holidayFormInputs.leaveType.addEventListener('change', () => this.toggleHolidayFormFields());
        this.elements.holidayFormInputs.startDate.addEventListener('change', () => this.checkHolidayCollision());
        this.elements.holidayFormInputs.endDate.addEventListener('change', () => this.checkHolidayCollision());
        
        this.elements.publicHolidayForm.addEventListener('submit', e => this.handlePublicHolidayEdit(e));
        this.elements.cancelPublicHolidayBtn.addEventListener('click', () => this.closeModal(this.elements.publicHolidayModal));
        this.elements.buttons.viewAllPublicHolidays.addEventListener('click', () => this.openAllPublicHolidaysModal());
        this.elements.buttons.addPublicHolidayManual.addEventListener('click', () => this.openPublicHolidayModal());
        this.elements.buttons.closeAllPublicHolidays.addEventListener('click', () => this.closeModal(this.elements.allPublicHolidaysModal));

        this.elements.closeChangelogBtn.addEventListener('click', () => {
            this.closeModal(this.elements.changelogModal);
            localStorage.setItem('holiday_tracker_version', this.state.currentVersion);
        });

        this.elements.buttons.viewAllUpcoming.addEventListener('click', () => this.viewAllFiltered('Upcoming'));
        this.elements.buttons.closeCalendarDayModal.addEventListener('click', () => this.closeModal(this.elements.calendarDayModal));
        
        document.body.addEventListener('click', e => {
            const button = e.target.closest('button');
            if (!button) return;

            const holidayRow = button.closest('[data-id]');
            const employeeCard = button.closest('.card[data-employee-id]');
            const publicHolidayItem = button.closest('.public-holiday-item[data-id]');
            
             if (button.classList.contains('view-notes-btn') && holidayRow) {
                const holiday = this.state.holidays.find(h => h.id === holidayRow.dataset.id);
                if (holiday && holiday.notes) this.openNotesModal(holiday.notes);
                return; 
            }

            if (holidayRow && (button.closest('#all-holidays-list') || button.closest('#all-holidays-cards') || button.closest('#pending-requests-list'))) {
                this.handleHolidayAction(button, holidayRow.dataset.id);
            }
            if (publicHolidayItem) {
                this.handlePublicHolidayAction(button, publicHolidayItem.dataset.id);
            }
            if (employeeCard && button.closest('.actions')) {
                e.stopPropagation(); 
                this.handleEmployeeAction(button, employeeCard.dataset.employeeId);
            } else if (employeeCard) {
                 this.openEmployeeDetailsModal(employeeCard.dataset.employeeId);
            }
            if (button.id === 'add-employee-btn') {
                this.openEmployeeModal();
            }
        });

        this.elements.calendarGrid.addEventListener('click', e => {
            const dayCell = e.target.closest('.calendar-day');
            if (dayCell && dayCell.dataset.date) this.openCalendarDayModal(dayCell.dataset.date);
        });
        
        this.elements.calendarDayModalContent.addEventListener('click', e => {
            const employeeEl = e.target.closest('[data-employee-id]');
            if (employeeEl) {
                this.closeModal(this.elements.calendarDayModal);
                this.openEmployeeDetailsModal(employeeEl.dataset.employeeId);
            }
        });
        
        this.elements.pagination.prevBtn.addEventListener('click', () => {
            if (this.state.pagination.currentPage > 1) {
                this.state.pagination.currentPage--;
                this.renderAllHolidaysView();
            }
        });
        this.elements.pagination.nextBtn.addEventListener('click', () => {
            if (this.state.pagination.currentPage < this.state.pagination.totalPages) {
                this.state.pagination.currentPage++;
                this.renderAllHolidaysView();
            }
        });
        
        this.elements.dashboard.onLeaveViewToggles.addEventListener('click', e => {
            const button = e.target.closest('.toggle-view-btn');
            if (button) {
                this.state.onLeaveView = button.dataset.view;
                this.elements.dashboard.onLeaveViewToggles.querySelectorAll('.toggle-view-btn').forEach(btn => btn.classList.remove('active'));
                button.classList.add('active');
                this.renderOnApproach();
            }
        });

        this.elements.publicRequest.showBtn.addEventListener('click', () => this.openPublicRequestModal());
        this.elements.publicRequest.cancelBtn.addEventListener('click', () => this.closeModal(this.elements.publicRequest.modal));
        this.elements.publicRequest.form.addEventListener('submit', e => this.handlePublicRequestFormSubmit(e));
        this.elements.publicRequest.employeeSearch.addEventListener('input', () => this.renderPublicEmployeeSelectionList());
        this.elements.publicRequest.employeeList.addEventListener('click', e => {
            const item = e.target.closest('.employee-select-item');
            if (item) this.togglePublicEmployeeSelection(item.dataset.id);
        });
        this.elements.publicRequest.selectedTag.addEventListener('click', e => {
             const button = e.target.closest('.employee-tag-remove');
             if (button) this.togglePublicEmployeeSelection(button.dataset.id);
        });

        
        this.elements.bulkActions.selectAllCheckbox.addEventListener('change', e => this.handleSelectAllHolidays(e));
        this.elements.lists.allHolidays.addEventListener('change', e => this.handleHolidayCheckboxChange(e));
        this.elements.bulkActions.approveBtn.addEventListener('click', () => this.handleBulkUpdate('Approved'));
        this.elements.bulkActions.denyBtn.addEventListener('click', () => this.handleBulkUpdate('Denied'));

        this.elements.holidayFormInputs.employeeList.addEventListener('click', e => {
            const item = e.target.closest('.employee-select-item');
            if (item) {
                this.toggleEmployeeSelection(item.dataset.id);
            }
        });

        this.elements.holidayFormInputs.selectedTags.addEventListener('click', e => {
            const button = e.target.closest('.employee-tag-remove');
            if (button) {
                this.toggleEmployeeSelection(button.dataset.id);
            }
        });

        this.elements.notesModal.closeBtn.addEventListener('click', () => this.closeModal(this.elements.notesModal.modal));
    },
    
    async syncPublicEmployeeList() {
        const btn = this.elements.settings.syncPublicEmployeesBtn;
        btn.disabled = true;
        btn.textContent = 'Syncing...';

        try {
            const publicEmployeesCollectionRef = this._getPublicCollectionRef(`employees_${DEFAULT_ADMIN_ID}`);

            const existingDocsSnapshot = await getDocs(publicEmployeesCollectionRef);
            const deleteBatch = writeBatch(db);
            existingDocsSnapshot.forEach(doc => {
                deleteBatch.delete(doc.ref);
            });
            await deleteBatch.commit();
            
            const addBatch = writeBatch(db);
            this.state.employees.forEach(emp => {
                const newPublicDocRef = doc(publicEmployeesCollectionRef, emp.id);
                const simplifiedEmployee = {
                    id: emp.id,
                    name: emp.name,
                    picture: emp.picture || ''
                };
                addBatch.set(newPublicDocRef, simplifiedEmployee);
            });
            await addBatch.commit();

            this.showToast('Public employee list synced successfully!');
        } catch (error) {
            console.error("Error syncing public employee list:", error);
            this.showToast('Failed to sync public list. Check console for details.');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Sync Public Employee List';
        }
    },

    async openPublicRequestModal() {
        const btn = this.elements.publicRequest.showBtn;
        this.elements.publicRequest.btnText.classList.add('hidden');
        this.elements.publicRequest.loader.classList.remove('hidden');
        btn.disabled = true;

        this.elements.publicRequest.form.reset();
        this.state.selectedPublicEmployee = null;
        this.renderSelectedPublicEmployeeTag();
        this.populateLeaveTypeSelect(this.elements.publicRequest.leaveType);

        try {
            if (!auth.currentUser || auth.currentUser.isAnonymous) {
                 await signInAnonymously(auth);
            }
            const publicEmployeesCollectionRef = this._getPublicCollectionRef(`employees_${DEFAULT_ADMIN_ID}`);
            const snapshot = await getDocs(publicEmployeesCollectionRef);

            if (!snapshot.empty) {
                this.state.publicEmployees = snapshot.docs.map(doc => doc.data());
                if (this.state.publicEmployees.length > 0) {
                    this.renderPublicEmployeeSelectionList();
                    this.openModal(this.elements.publicRequest.modal);
                } else {
                     this.showToast("No employees found on the public list. The admin needs to sync it.");
                }
            } else {
                this.showToast("Public employee list not found. Please ask the admin to sync it from the settings.");
            }
        } catch (error) {
            console.error("Error fetching employees for public form:", error);
            this.showToast("Could not load employee data. Check permissions.");
        } finally {
            this.elements.publicRequest.btnText.classList.remove('hidden');
            this.elements.publicRequest.loader.classList.add('hidden');
            btn.disabled = false;
        }
    },

    async handlePublicRequestFormSubmit(e) {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        submitBtn.disabled = true;

        if (!this.state.selectedPublicEmployee) {
            this.showToast("Please select your name.");
            submitBtn.disabled = false;
            return;
        }

        const holidayData = {
            employeeId: this.state.selectedPublicEmployee,
            leaveType: this.elements.publicRequest.leaveType.value,
            startDate: this.elements.publicRequest.startDate.value,
            endDate: this.elements.publicRequest.endDate.value,
            destination: this.elements.publicRequest.destination.value,
            notes: this.elements.publicRequest.notes.value,
            status: 'Pending',
        };
        
        const userBasePath = `artifacts/${appId}/users/${DEFAULT_ADMIN_ID}`;
        const holidaysCollection = collection(db, `${userBasePath}/holidays`);

        try {
            await addDoc(holidaysCollection, holidayData);
            this.closeModal(this.elements.publicRequest.modal);
            this.showToast("Your request has been submitted for approval.");
        } catch (error) {
            console.error("Error submitting public request:", error);
            this.showToast("Failed to submit request. Please try again.");
        } finally {
            submitBtn.disabled = false;
        }
    },
    
    compressImage(file, options = {}) {
        const { maxWidth = 96, maxHeight = 96, quality = 0.7 } = options;
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            reader.onload = event => {
                const img = new Image();
                img.src = event.target.result;
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    let width = img.width;
                    let height = img.height;

                    if (width > height) {
                        if (width > maxWidth) { height *= maxWidth / width; width = maxWidth; }
                    } else {
                        if (height > maxHeight) { width *= maxHeight / height; height = maxHeight; }
                    }
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    resolve(canvas.toDataURL('image/jpeg', quality)); 
                }
                img.onerror = error => reject(error);
            }
            reader.onerror = error => reject(error);
        });
    },

    async handleAdminProfileSubmit(e) {
        e.preventDefault();
        const displayName = this.elements.settings.userDisplayName.value;
        const profilePictureFile = this.elements.settings.userProfilePicture.files[0];
        const user = auth.currentUser;

        if (!user) return;
        
        try {
            await updateProfile(user, { displayName });

            if (profilePictureFile) {
                const photoURL = await this.compressImage(profilePictureFile, { maxWidth: 128, maxHeight: 128, quality: 0.8 });
                this.state.settings.profilePicture = photoURL;
            }
            
            await this.saveUserSettings();

            this.showToast("Profile updated successfully!");
            this.renderAdminProfile(); 
            this.renderDynamicHeader();
        } catch (error) {
            console.error("Error updating profile: ", error);
            this.showToast("Failed to update profile. Image may be too large.");
        }
    },

    renderAdminProfile() {
        const user = auth.currentUser;
        if (!user) return;

        this.elements.settings.userDisplayName.value = user.displayName || '';

        const profilePicUrl = this.state.settings.profilePicture || `https://placehold.co/64x64/e2e8f0/64748b?text=${(user.displayName || 'A').charAt(0)}`;
        
        [this.elements.dynamicHeader.avatar].forEach(el => {
            if(el) {
                el.src = profilePicUrl;
                el.classList.remove('hidden');
            }
        });
    },

    applyTheme() {
        const theme = this.state.settings.theme || 'light';
        this.elements.html.setAttribute('data-theme', theme);
        const isDark = theme === 'dark';
        this.elements.themeIcon.setAttribute('data-lucide', isDark ? 'moon' : 'sun');
        this.elements.themeToggle.checked = isDark;
        this.elements.themeLabel.textContent = isDark ? 'Dark' : 'Light';
        this.applyAccentColor();
        this.updateLogo();
        lucide.createIcons();
    },

    toggleTheme() {
        this.state.settings.theme = this.state.settings.theme === 'light' ? 'dark' : 'light';
        this.applyTheme();
        this.saveUserSettings();
    },

    applyAccentColor() {
        const colorName = this.state.settings.accentColor || 'indigo';
        const color = this.accentColors[colorName];
        if (!color) return;
        const root = this.elements.html;
        root.style.setProperty('--accent-color', color.main);
        root.style.setProperty('--accent-color-hover', color.hover);
        root.style.setProperty('--accent-rgb', color.rgb);
        root.style.setProperty('--accent-gradient', `linear-gradient(45deg, ${color.main}, ${color.hover})`);
        root.style.setProperty('--text-sidebar-active-text', color.main);
        root.style.setProperty('--text-sidebar-active-bg', `rgba(${color.rgb}, 0.1)`);
    },

    handleLogoUpload(e, theme) {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (event) => {
            this.state.settings.logos[theme] = event.target.result;
            this.saveUserSettings();
            this.updateLogo();
            this.showToast(`${theme.charAt(0).toUpperCase() + theme.slice(1)} logo updated.`);
        };
        reader.readAsDataURL(file);
    },

    updateLogo() {
        const currentThemeLogo = this.state.settings.logos[this.state.settings.theme];
        const darkLogo = this.state.settings.logos.dark;
        const lightLogo = this.state.settings.logos.light;
        
        const mainLogoUrl = currentThemeLogo || (this.state.settings.theme === 'dark' ? darkLogo : lightLogo) || darkLogo || lightLogo;
         [this.elements.settings.logoDisplay, this.elements.settings.loginLogoDisplay, this.elements.settings.mobileLogoDisplay].forEach(el => {
            if (el) {
                el.src = mainLogoUrl;
                el.style.display = mainLogoUrl ? 'block' : 'none';
            }
        });

        const faviconUrl = darkLogo || lightLogo;
        if (faviconUrl) {
            let link = document.querySelector("link[rel~='icon']");
            if (!link) {
                link = document.createElement('link');
                link.rel = 'icon';
                document.getElementsByTagName('head')[0].appendChild(link);
            }
            link.href = faviconUrl;
        }
    },

    switchView(viewId) {
        this.state.currentView = viewId;
        
        const isDashboard = viewId === 'dashboard';
        this.elements.dynamicHeader.container.style.display = isDashboard ? 'flex' : 'none';
        this.elements.pageTitle.style.display = isDashboard ? 'none' : 'block';

        if (!isDashboard) {
            const linkElement = document.getElementById(`nav-${viewId}`) || document.getElementById(`mobile-nav-${viewId}`);
            if (linkElement) {
                const tooltip = linkElement.querySelector('.tooltip');
                const navText = linkElement.querySelector('.nav-text');
                this.elements.pageTitle.textContent = tooltip ? tooltip.textContent : (navText ? navText.textContent : 'Dashboard');
            }
        } else {
             this.renderDynamicHeader();
        }

        this.elements.views.forEach(v => v.classList.add('hidden'));
        document.getElementById(`view-${viewId}`).classList.remove('hidden');
        
        document.querySelectorAll('.sidebar-link, .mobile-nav-link').forEach(l => l.classList.remove('active'));
        document.getElementById(`nav-${viewId}`)?.classList.add('active');
        document.getElementById(`mobile-nav-${viewId}`)?.classList.add('active');

        this.render();
    },

    render() {
        if(!this.state.initialDataLoaded) return;
        const viewRenderers = { 
            'dashboard': this.renderDashboard.bind(this), 
            'all-holidays': this.renderAllHolidaysView.bind(this), 
            'calendar': this.renderCalendar.bind(this), 
            'employees': this.renderEmployeeList.bind(this), 
            'settings': this.renderSettings.bind(this), 
        };
        if(this.state.currentView && viewRenderers[this.state.currentView]) {
            viewRenderers[this.state.currentView]();
        }
        lucide.createIcons();
    },

    renderDashboard() {
        this.renderDynamicHeader();
        this.renderMetricCards();
        this.renderPendingRequests();
        this.renderOnApproach();
        this.renderUpcomingBirthdays();
        this.renderUpcomingPublicHolidays();
        this.renderUpcomingHolidays();
    },

    renderSettings() {
        this.renderAccentColorPicker();
        this.renderAdminProfile();
    },

    renderMetricCards() {
        const onLeave = this.state.holidays.filter(h => this.getHolidayStatus(h).statusText === 'On Leave').length;
        const upcoming = this.state.holidays.filter(h => h.status === 'Approved' && this.parseDateUTC(h.startDate) > new Date()).length;
        const pending = this.state.holidays.filter(h => h.status === 'Pending').length;
        
        this.animateValue(this.elements.metrics.onLeave, onLeave);
        this.animateValue(this.elements.metrics.upcoming, upcoming);
        this.animateValue(this.elements.metrics.pending, pending);
        this.animateValue(this.elements.metrics.employees, this.state.employees.length);
    },

    animateValue(element, end) {
        if (!element) return;
        let start = parseInt(element.textContent) || 0;
        if (start === end) return;
        let duration = 1000;
        let range = end - start;
        let current = start;
        let increment = end > start ? 1 : -1;
        let stepTime = Math.abs(Math.floor(duration / range));
        if (stepTime < 10) stepTime = 10;
        
        let timer = setInterval(() => {
            current += increment;
            element.textContent = current;
            if (current == end) {
                clearInterval(timer);
            }
        }, stepTime);
    },

    renderPendingRequests() {
        const pending = this.state.holidays.filter(h => h.status === 'Pending').sort((a,b) => this.parseDateUTC(b.startDate) - this.parseDateUTC(a.startDate));
        if (pending.length === 0) { 
            this.elements.lists.pending.innerHTML = this.getEmptyStateSVG('No pending requests.');
            return; 
        }
        this.elements.lists.pending.innerHTML = pending.map(h => `<div data-id="${h.id}" class="request-item flex items-center justify-between p-3 rounded-lg" style="background-color: var(--bg-tertiary);"><div class="flex items-center gap-3"><img class="h-8 w-8 rounded-full object-cover" src="${this.state.employees.find(a=>a.id === h.employeeId)?.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt=""><div class="flex flex-col"><p class="font-semibold">${this.getEmployeeName(h.employeeId)}</p><p class="text-sm" style="color: var(--text-secondary);">${h.leaveType} &bull; ${this.formatDate(h.startDate)}</p></div></div><div><button class="approve-btn p-2 rounded-full hover:bg-green-500/20 text-green-500"><i data-lucide="check" class="w-5 h-5"></i></button><button class="deny-btn p-2 rounded-full hover:bg-red-500/20 text-red-500"><i data-lucide="x" class="w-5 h-5"></i></button></div></div>`).join('');
    },
    
    renderOnApproach() {
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const onHoliday = this.state.holidays
            .filter(h => { 
                const s = this.parseDateUTC(h.startDate), e = this.parseDateUTC(h.endDate); 
                return h.status === 'Approved' && today >= s && today <= e; 
            })
            .map(h => ({...h, employee: this.state.employees.find(e => e.id === h.employeeId)}))
            .filter(h => h.employee)
            .sort((a, b) => {
                const aIsStaff = a.employee.role === 'Staff';
                const bIsStaff = b.employee.role === 'Staff';
                if (aIsStaff !== bIsStaff) return aIsStaff ? -1 : 1;
                return this.parseDateUTC(a.endDate) - this.parseDateUTC(b.endDate);
            });

        if (onHoliday.length === 0) { 
            this.elements.lists.onApproach.innerHTML = `<div class="col-span-full">${this.getEmptyStateSVG('No one is on holiday today.')}</div>`; 
            return; 
        }
        
        if (this.state.onLeaveView === 'condensed') {
            this.elements.lists.onApproach.className = 'grid grid-cols-1 gap-2';
            this.elements.lists.onApproach.innerHTML = onHoliday.map(h => this.createOnApproachCondensedItem(h, h.employee)).join('');
        } else {
            this.elements.lists.onApproach.className = 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6';
            this.elements.lists.onApproach.innerHTML = onHoliday.map(h => {
                const duration = this.getLeaveDuration(h.startDate, h.endDate);
                if ((h.leaveType === 'Vacation' || h.leaveType === 'Personal') && duration > 1) {
                    return this.createOnApproachLongHolidayCard(h, h.employee, today);
                } else {
                    return this.createOnApproachShortHolidayCard(h, h.employee);
                }
            }).join('');
        }
    },

    createOnApproachCondensedItem(holiday, employee) {
        const returnDateHtml = this.getReturnDateHtml(holiday.endDate);
        return `
            <div class="p-3 rounded-lg flex items-center justify-between" style="background-color: var(--bg-tertiary);">
                <div class="flex items-center gap-3">
                    <img class="h-8 w-8 rounded-full object-cover" src="${employee?.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                    <div>
                        <p class="font-semibold text-sm">${employee.name}</p>
                        <p class="text-xs" style="color: var(--text-secondary);">${holiday.leaveType}</p>
                    </div>
                </div>
                <div class="text-xs text-right">
                    <p class="font-medium" style="color: var(--text-secondary);">Returning</p>
                    <p class="font-semibold" style="color: var(--accent-color);">${returnDateHtml}</p>
                </div>
            </div>
        `;
    },

    createOnApproachShortHolidayCard(holiday, employee) {
        const destinationHTML = holiday.destination ? `<span class="mx-2" style="color: var(--border-primary);">|</span><i data-lucide="map-pin" class="w-4 h-4 mr-1"></i><span>${holiday.destination}</span>` : '';
        const returnDateHtml = this.getReturnDateHtml(holiday.endDate);
        const leaveType = this.state.leaveTypes.find(lt => lt.name === holiday.leaveType) || {};
        const color = leaveType.color || 'var(--accent-color)';

        return `
            <div class="p-5 rounded-lg" style="background-color: var(--bg-tertiary);">
                <div class="flex items-center justify-between">
                    <div class="flex items-center gap-3">
                        <img class="h-10 w-10 rounded-full object-cover" src="${employee?.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                        <div>
                            <p class="font-bold text-lg">${this.getEmployeeName(holiday.employeeId)}</p>
                            <div class="flex items-center text-sm" style="color: var(--text-secondary);">
                                <span class="w-2 h-2 rounded-full mr-2" style="background-color: ${color};"></span>
                                <span>${holiday.leaveType}</span>${destinationHTML}
                            </div>
                        </div>
                    </div>
                    <div class="text-right">
                        <p class="font-semibold">Returning</p>
                        <p class="font-bold" style="color: var(--accent-color);">${returnDateHtml}</p>
                    </div>
                </div>
            </div>`;
    },

    createOnApproachLongHolidayCard(holiday, employee, today) {
        const totalDays = this.getTotalLeaveDuration(holiday.startDate, holiday.endDate);
        const daysPassed = this.getTotalLeaveDuration(holiday.startDate, today.toISOString().split('T')[0]);
        const progress = totalDays > 0 ? Math.min((daysPassed / totalDays) * 100, 100) : 0;
        const destinationHTML = holiday.destination ? `<span class="mx-2" style="color: var(--border-primary);">|</span><i data-lucide="map-pin" class="w-4 h-4 mr-1"></i><span>${holiday.destination}</span>` : '';
        const returnDateHtml = this.getReturnDateHtml(holiday.endDate);
        const leaveType = this.state.leaveTypes.find(lt => lt.name === holiday.leaveType) || {};
        const color = leaveType.color || 'var(--accent-color)';

        return `
            <div class="p-5 rounded-lg" style="background-color: var(--bg-tertiary);">
                <div class="flex items-center justify-between mb-3">
                    <div class="flex items-center gap-3">
                        <img class="h-10 w-10 rounded-full object-cover" src="${employee?.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                        <div>
                            <p class="font-bold text-lg">${this.getEmployeeName(holiday.employeeId)}</p>
                            <div class="flex items-center text-sm" style="color: var(--text-secondary);">
                                <span class="w-2 h-2 rounded-full mr-2" style="background-color: ${color};"></span>
                                <span>${holiday.leaveType}</span>${destinationHTML}
                            </div>
                        </div>
                    </div>
                    <div class="text-right">
                        <p class="font-semibold">Returning</p>
                        <p class="font-bold" style="color: var(--accent-color);">${returnDateHtml}</p>
                    </div>
                </div>
                <div class="flight-path mt-4">
                    <div class="flight-progress" style="width: ${progress}%"></div>
                    <div class="plane-icon" style="left: calc(${progress}% - 8px)"><i data-lucide="plane" class="w-4 h-4"></i></div>
                </div>
                <div class="flex justify-between text-xs mt-2" style="color: var(--text-secondary);">
                    <span>Departed</span><span>Landed</span>
                </div>
            </div>`;
    },
    
    getReturnDateHtml(endDateStr) {
        const endDate = this.parseDateUTC(endDateStr);
        const returnDate = new Date(endDate);
        returnDate.setUTCDate(returnDate.getUTCDate() + 1);
        
        const nextWorkingDay = this.getNextWorkingDay(returnDate);
        
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const tomorrow = new Date(today);
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
        const nextWorkingDayFromToday = this.getNextWorkingDay(tomorrow);

        if (nextWorkingDay.getTime() === today.getTime()) {
            return 'Today';
        }
        if (nextWorkingDay.getTime() === nextWorkingDayFromToday.getTime()) {
            return 'Tomorrow';
        }
        return this.formatDate(nextWorkingDay.toISOString().split('T')[0]);
    },

    getNextWorkingDay(date) {
        let currentDate = new Date(date);
        const publicHolidayDates = new Set(this.state.publicHolidays.map(ph => this.parseDateUTC(ph.date).getTime()));
        while(true) {
            const dayOfWeek = currentDate.getUTCDay();
            const isWeekend = dayOfWeek === 0 || dayOfWeek === 6; // Sunday or Saturday
            const isPublicHoliday = publicHolidayDates.has(currentDate.getTime());
            if (!isWeekend && !isPublicHoliday) {
                return currentDate;
            }
            currentDate.setUTCDate(currentDate.getUTCDate() + 1);
        }
    },

    renderUpcomingBirthdays() {
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        
        const upcoming = this.state.employees.map(employee => {
            if (!employee.dob) return null;
            const dob = this.parseDateUTC(employee.dob);
            let nextBirthday = new Date(Date.UTC(today.getUTCFullYear(), dob.getUTCMonth(), dob.getUTCDate()));
            if (nextBirthday < today) {
                nextBirthday.setUTCFullYear(today.getUTCFullYear() + 1);
            }
            return { ...employee, nextBirthday };
        }).filter(Boolean)
        .sort((a, b) => a.nextBirthday - b.nextBirthday)
        .slice(0, 5);

        if (upcoming.length === 0) { 
            this.elements.lists.upcomingBirthdays.innerHTML = this.getEmptyStateSVG('No upcoming birthdays.');
            return; 
        }
        
        this.elements.lists.upcomingBirthdays.innerHTML = upcoming.map(employee => {
            const isToday = employee.nextBirthday.getUTCFullYear() === today.getUTCFullYear() &&
                              employee.nextBirthday.getUTCMonth() === today.getUTCMonth() &&
                              employee.nextBirthday.getUTCDate() === today.getUTCDate();
            const cardClass = isToday ? 'birthday-today' : '';
            const dateText = isToday ? 'Today!' : this.formatDate(employee.nextBirthday.toISOString().split('T')[0]);

            return `<div class="card p-4 flex items-center justify-between ${cardClass}">
                        <div class="flex items-center gap-3">
                            <img class="h-8 w-8 rounded-full object-cover" src="${employee.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                            <div><p class="font-semibold">${employee.name}</p></div>
                        </div>
                        <div class="text-sm font-medium">
                            <i data-lucide="cake" class="w-4 h-4 inline-block mr-2 text-pink-500"></i>${dateText}
                        </div>
                    </div>`;
        }).join('');
    },
    
    renderAccentColorPicker() {
        this.elements.settings.accentColorPicker.innerHTML = Object.keys(this.accentColors).map(colorName => {
            const color = this.accentColors[colorName];
            const isActive = this.state.settings.accentColor === colorName;
            return `<button class="color-swatch ${isActive ? 'active' : ''}" data-color="${colorName}" style="background-color: ${color.main};"></button>`;
        }).join('');
    },

    renderAllHolidaysView() {
        const filtered = this.getFilteredHolidays();
        
        this.state.pagination.totalPages = Math.ceil(filtered.length / this.state.pagination.itemsPerPage);
        if (this.state.pagination.currentPage > this.state.pagination.totalPages) {
            this.state.pagination.currentPage = this.state.pagination.totalPages || 1;
        }

        const startIndex = (this.state.pagination.currentPage - 1) * this.state.pagination.itemsPerPage;
        const endIndex = startIndex + this.state.pagination.itemsPerPage;
        const paginatedHolidays = filtered.slice(startIndex, endIndex);

        this.renderAllHolidaysTable(paginatedHolidays);
        this.renderAllHolidaysCards(paginatedHolidays);
        this.renderPaginationControls(filtered.length);
        this.renderQuickStats(filtered);
        this.renderBulkActionBar();
        lucide.createIcons();
    },

    getFilteredHolidays() {
        this.elements.filters.leaveType.value = this.state.filters.leaveType;
        this.elements.filters.status.value = this.state.filters.status;
        this.elements.filters.month.value = this.state.filters.month;
        this.elements.filters.role.value = this.state.filters.holidayRole;

        const searchTerm = this.elements.filters.search.value.toLowerCase();
        const typeFilter = this.state.filters.leaveType;
        const statusFilter = this.state.filters.status;
        const monthFilter = this.state.filters.month;
        const roleFilter = this.state.filters.holidayRole;
        const timePeriodFilter = this.state.filters.timePeriod;
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);

        return this.state.holidays.filter(h => {
            const employee = this.state.employees.find(a => a.id == h.employeeId);
            if (!employee) return false;

            const nameMatch = searchTerm === '' || employee.name.toLowerCase().includes(searchTerm);
            const typeMatch = typeFilter === 'all' || h.leaveType === typeFilter;
            const roleMatch = roleFilter === 'all' || (employee.role || 'Agent') === roleFilter;
            
            const startDate = this.parseDateUTC(h.startDate);
            const endDate = this.parseDateUTC(h.endDate);
            const isOnLeave = h.status === 'Approved' && today >= startDate && today <= endDate;

            let statusMatch = statusFilter === 'all' || h.status === statusFilter;
            if (statusFilter === 'On Leave') {
                statusMatch = isOnLeave;
            } else if (statusFilter === 'Approved') {
                statusMatch = h.status === 'Approved' && !isOnLeave && startDate > today;
            }
            
            const monthMatch = monthFilter === 'all' || (startDate.getUTCMonth() == monthFilter || endDate.getUTCMonth() == monthFilter);

            let timePeriodMatch = true;
            if (timePeriodFilter === 'future') {
                timePeriodMatch = startDate > today;
            }

            return nameMatch && typeMatch && statusMatch && monthMatch && roleMatch && timePeriodMatch;
        }).sort((a, b) => this.parseDateUTC(b.startDate) - this.parseDateUTC(a.startDate));
    },

    renderAllHolidaysTable(holidays) {
        this.elements.lists.allHolidays.innerHTML = holidays.length === 0 ? `<tr><td colspan="7" class="text-center py-8" style="color: var(--text-secondary);">No holidays found.</td></tr>` : holidays.map(h => this.createHolidayRow(h)).join('');
    },

    renderAllHolidaysCards(holidays) {
        this.elements.lists.allHolidaysCards.innerHTML = holidays.length === 0 ? `<p class="text-center py-8" style="color: var(--text-secondary);">No holidays found.</p>` : holidays.map(h => this.createHolidayCard(h)).join('');
    },

    renderPaginationControls(totalItems) {
        if (totalItems <= this.state.pagination.itemsPerPage) {
            this.elements.pagination.controls.classList.add('hidden');
            return;
        }
        this.elements.pagination.controls.classList.remove('hidden');
        this.elements.pagination.pageInfo.textContent = `Page ${this.state.pagination.currentPage} of ${this.state.pagination.totalPages}`;
        this.elements.pagination.prevBtn.disabled = this.state.pagination.currentPage === 1;
        this.elements.pagination.nextBtn.disabled = this.state.pagination.currentPage === this.state.pagination.totalPages;
    },
    
    createHolidayRow(h) {
        const { statusText, statusStyle } = this.getHolidayStatus(h);
        const employee = this.state.employees.find(a => a.id == h.employeeId);
        if (!employee) return '';
        
        let actionsHtml = `<button class="edit-btn p-1 text-blue-500 hover:text-blue-700"><i data-lucide="file-pen-line" class="w-4 h-4"></i></button><button class="delete-btn p-1 text-red-500 hover:text-red-700 ml-2"><i data-lucide="trash-2" class="w-4 h-4"></i></button>`;
        if(h.notes) {
             actionsHtml = `<button class="view-notes-btn p-1 text-gray-500 hover:text-gray-700"><i data-lucide="message-square" class="w-4 h-4"></i></button>` + actionsHtml;
        }

        if (h.status === 'Pending') {
            actionsHtml = `<button class="approve-btn p-1 rounded-full hover:bg-green-100 text-green-500"><i data-lucide="check" class="w-4 h-4"></i></button><button class="deny-btn p-1 rounded-full hover:bg-red-100 text-red-500 ml-2"><i data-lucide="x" class="w-4 h-4"></i></button>` + actionsHtml;
        }
        
        const businessDays = this.getLeaveDuration(h.startDate, h.endDate);
        const totalDays = this.getTotalLeaveDuration(h.startDate, h.endDate);
        const daysText = `${businessDays} <span class='text-xs' style='color: var(--text-tertiary);'>(${totalDays} total)</span>`;
        const isPending = h.status === 'Pending';
        const checkboxHtml = `<td class="px-2 py-4"><input type="checkbox" class="holiday-checkbox" value="${h.id}" ${this.state.selectedHolidays.includes(h.id) ? 'checked' : ''} ${!isPending ? 'disabled' : ''}></td>`;

        return `<tr data-id="${h.id}" class="hover:bg-gray-500/10 transition-colors">${checkboxHtml}<td class="px-6 py-4 whitespace-nowrap"><div class="flex items-center"><img class="h-10 w-10 rounded-full object-cover" src="${employee.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt=""><div class="ml-4"><div class="text-sm font-medium">${employee.name}</div><div class="text-xs" style="color: var(--text-secondary);">${employee.role || 'Agent'}</div></div></div></td><td class="px-6 py-4 whitespace-nowrap text-sm">${h.leaveType}</td><td class="px-6 py-4 whitespace-nowrap text-sm">${this.formatDate(h.startDate)} - ${this.formatDate(h.endDate)}</td><td class="px-6 py-4 whitespace-nowrap text-sm">${daysText}</td><td class="px-6 py-4 whitespace-nowrap"><span class="px-3 py-1 inline-flex text-xs leading-5 font-semibold rounded-full" style="${statusStyle}">${statusText}</span></td><td class="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">${actionsHtml}</td></tr>`;
    },

    createHolidayCard(h) {
        const { statusText, statusStyle } = this.getHolidayStatus(h);
        const employee = this.state.employees.find(a => a.id == h.employeeId);
        if (!employee) return '';
        
        let actionsHtml = `<button class="edit-btn p-1 text-gray-500 hover:text-blue-600"><i data-lucide="file-pen-line" class="w-5 h-5"></i></button><button class="delete-btn p-1 text-gray-500 hover:text-red-600"><i data-lucide="trash-2" class="w-5 h-5"></i></button>`;
        if(h.notes) {
             actionsHtml = `<button class="view-notes-btn p-1 text-gray-500 hover:text-gray-700"><i data-lucide="message-square" class="w-5 h-5"></i></button>` + actionsHtml;
        }

        if (h.status === 'Pending') {
            actionsHtml = `<button class="approve-btn p-1 text-green-500 hover:bg-green-100 rounded-full"><i data-lucide="check" class="w-5 h-5"></i></button><button class="deny-btn p-1 text-red-500 hover:bg-red-100 rounded-full"><i data-lucide="x" class="w-5 h-5"></i></button>` + actionsHtml;
        }
        const businessDays = this.getLeaveDuration(h.startDate, h.endDate);

        return `
            <div class="holiday-card card p-4" data-id="${h.id}">
                <div class="flex justify-between items-start">
                    <div class="flex items-center gap-3">
                        <img class="h-10 w-10 rounded-full object-cover" src="${employee.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                        <div>
                            <p class="font-bold">${employee.name}</p>
                            <p class="text-sm" style="color: var(--text-secondary);">${h.leaveType}</p>
                        </div>
                    </div>
                    <span class="px-3 py-1 inline-flex text-xs leading-5 font-semibold rounded-full" style="${statusStyle}">${statusText}</span>
                </div>
                <div class="mt-4 flex justify-between items-center text-sm">
                    <div>
                        <p style="color: var(--text-secondary);">${this.formatDate(h.startDate)} - ${this.formatDate(h.endDate)}</p>
                        <p class="font-semibold">${businessDays} working day${businessDays !== 1 ? 's' : ''}</p>
                    </div>
                    <div class="flex gap-2">${actionsHtml}</div>
                </div>
            </div>
        `;
    },

    renderCalendar() {
        this.elements.calendarGrid.innerHTML = '';
        const year = this.state.calendarDate.getUTCFullYear(); const month = this.state.calendarDate.getUTCMonth();
        this.elements.calendarMonthYear.textContent = `${this.state.calendarDate.toLocaleString('default', { month: 'long' })} ${year}`;
        const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay(); const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
        const today = new Date();
        today.setUTCHours(0,0,0,0);

        for (let i = 0; i < firstDay; i++) this.elements.calendarGrid.innerHTML += `<div></div>`;
        for (let day = 1; day <= daysInMonth; day++) {
            const date = new Date(Date.UTC(year, month, day)); 
            const isToday = date.getTime() === today.getTime();
            const dayDiv = document.createElement('div');
            dayDiv.className = `calendar-day p-1 sm:p-2 rounded-lg min-h-[80px] sm:min-h-[100px] text-xs sm:text-sm border cursor-pointer hover:bg-gray-500/10 ${isToday ? 'today' : ''}`;
            dayDiv.style.borderColor = 'var(--border-primary)';
            dayDiv.style.backgroundColor = isToday ? '' : 'var(--bg-tertiary)';
            dayDiv.dataset.date = date.toISOString().split('T')[0];

            let content = `<div class="font-semibold text-right">${day}</div>`;
            const onLeaveToday = this.state.holidays.filter(h => h.status === 'Approved' && date >= this.parseDateUTC(h.startDate) && date <= this.parseDateUTC(h.endDate));
            const publicHolidayToday = this.state.publicHolidays.find(ph => !ph.archived && this.parseDateUTC(ph.date).getTime() === date.getTime());
            
            onLeaveToday.forEach(h => { 
                const leaveType = this.state.leaveTypes.find(lt => lt.name === h.leaveType);
                const color = leaveType ? leaveType.color : 'var(--accent-color)';
                content += `<div class="text-xs p-1 mt-1 rounded text-ellipsis whitespace-nowrap overflow-hidden text-white" style="background-color: ${color};" data-employee-id="${h.employeeId}">${this.getEmployeeName(h.employeeId)}</div>`; 
            });
            if(publicHolidayToday) { content += `<div class="text-xs p-1 mt-1 rounded text-ellipsis whitespace-nowrap overflow-hidden" style="background-color: var(--status-upcoming-bg); color: var(--status-upcoming);">${publicHolidayToday.name}</div>`; }
            
            if (onLeaveToday.length > 0) {
                content += this.renderCalendarPopover(onLeaveToday);
            }

            dayDiv.innerHTML = content;
            this.elements.calendarGrid.appendChild(dayDiv);
        }
    },

    renderEmployeeList() {
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const searchTerm = this.elements.filters.searchEmployees.value.toLowerCase();
        const roleFilter = this.state.filters.employeeRole;

        const filteredEmployees = this.state.employees.filter(employee => {
            const nameMatch = employee.name.toLowerCase().includes(searchTerm);
            const roleMatch = roleFilter === 'all' || (employee.role || 'Agent') === roleFilter;
            return nameMatch && roleMatch;
        });

        if (filteredEmployees.length === 0) {
            this.elements.lists.employees.innerHTML = `<div class="col-span-full">${this.getEmptyStateSVG('No employees found.')}</div>`;
            return;
        }

        this.elements.lists.employees.innerHTML = filteredEmployees
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(employee => {
            const taken = this.state.holidays.filter(h => h.employeeId == employee.id && h.status === 'Approved').reduce((acc, h) => acc + this.getLeaveDuration(h.startDate, h.endDate), 0);
            const pending = this.state.holidays.filter(h => h.employeeId == employee.id && h.status === 'Pending').reduce((acc, h) => acc + this.getLeaveDuration(h.startDate, h.endDate), 0);
            const available = employee.allowance - taken - pending;

            const isOnLeave = this.state.holidays.some(h => {
                const startDate = this.parseDateUTC(h.startDate);
                const endDate = this.parseDateUTC(h.endDate);
                return h.employeeId == employee.id && h.status === 'Approved' && today >= startDate && today <= endDate;
            });

            const hasUpcoming = this.state.holidays.some(h => {
                const startDate = this.parseDateUTC(h.startDate);
                return h.employeeId == employee.id && h.status === 'Approved' && startDate > today;
            });

            let statusDot = '';
            if (isOnLeave) statusDot = '<div class="status-dot status-dot-on-leave"></div>';
            else if (hasUpcoming) statusDot = '<div class="status-dot status-dot-upcoming"></div>';

            return `<div class="card p-5 cursor-pointer relative" data-employee-id="${employee.id}">
                <div class="absolute top-3 right-3 actions flex"><button class="employee-edit-btn p-1 text-gray-500 hover:text-blue-600"><i data-lucide="file-pen-line" class="w-4 h-4"></i></button><button class="employee-delete-btn p-1 text-gray-500 hover:text-red-600"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div>
                <div class="flex items-center gap-4">
                    <div class="avatar-wrapper">
                        <img class="h-12 w-12 rounded-full object-cover" src="${employee.picture || 'https://placehold.co/48x48/e2e8f0/64748b?text=A'}" alt="">
                        ${statusDot}
                    </div>
                    <div>
                        <h3 class="text-lg font-bold flex items-center">${employee.name}</h3>
                        <p class="text-sm" style="color: var(--text-secondary);">${employee.role || 'Agent'}</p>
                    </div>
                </div><div class="mt-4 space-y-2 text-sm"><div class="grid grid-cols-3 text-center divide-x" style="border-color: var(--border-primary);"><div><div class="font-bold text-lg">${employee.allowance}</div><div class="text-xs" style="color: var(--text-secondary);">Allowance</div></div><div><div class="font-bold text-lg">${taken}</div><div class="text-xs" style="color: var(--text-secondary);">Taken</div></div><div><div class="font-bold text-lg">${pending}</div><div class="text-xs" style="color: var(--text-secondary);">Pending</div></div></div><div class="text-center pt-2 mt-2 border-t" style="border-color: var(--border-primary);"><span class="font-bold text-lg" style="color: var(--accent-color);">${available}</span><span style="color: var(--text-secondary);"> days available</span></div></div></div>`;
        }).join('');
        lucide.createIcons();
    },
    
    openModal(modalEl) { modalEl.classList.add('visible'); },
    closeModal(modalEl) { modalEl.classList.remove('visible'); },
    
    openNotesModal(notes) {
        this.elements.notesModal.content.textContent = notes;
        this.openModal(this.elements.notesModal.modal);
    },

    openConfirmationModal(text, onConfirm) {
        document.getElementById('confirm-modal-text').textContent = text;
        const confirmBtn = document.getElementById('confirm-delete-btn'); const cancelBtn = document.getElementById('confirm-cancel-btn');
        const confirmHandler = () => { onConfirm(); this.closeModal(this.elements.confirmModal); cleanup(); };
        const cancelHandler = () => { this.closeModal(this.elements.confirmModal); cleanup(); };
        const cleanup = () => { confirmBtn.removeEventListener('click', confirmHandler); cancelBtn.removeEventListener('click', cancelHandler); };
        confirmBtn.addEventListener('click', confirmHandler); cancelBtn.addEventListener('click', cancelHandler);
        this.openModal(this.elements.confirmModal);
    },

    openHolidayModal(holiday = null) {
        this.elements.holidayForm.reset();
        this.state.selectedEmployees = [];
        if (holiday) {
            this.state.selectedEmployees.push(holiday.employeeId);
        }
        this.renderEmployeeSelectionList();
        this.renderSelectedEmployeeTags();
        this.populateLeaveTypeSelect();
        this.elements.holidayFormInputs.endDate.classList.remove('border-red-500'); 
        this.elements.dateError.classList.add('hidden');
        this.elements.holidayFormInputs.collisionWarning.classList.add('hidden');
        if (holiday) {
            this.elements.holidayModalTitle.textContent = 'Edit Holiday';
            document.getElementById('holiday-id').value = holiday.id;
            document.getElementById('leave-type').value = holiday.leaveType;
            document.getElementById('start-date').value = holiday.startDate;
            document.getElementById('end-date').value = holiday.endDate;
            this.elements.holidayFormInputs.destination.value = holiday.destination || '';
            this.elements.holidayFormInputs.leaveNotes.value = holiday.notes || '';
            this.elements.holidayFormInputs.preApprovedToggle.checked = holiday.status === 'Approved';
        } else {
            this.elements.holidayModalTitle.textContent = 'Add New Holiday';
            document.getElementById('holiday-id').value = '';
            this.elements.holidayFormInputs.preApprovedToggle.checked = false;
        }
        this.toggleHolidayFormFields();
        this.openModal(this.elements.holidayModal);
    },

    openEmployeeModal(employee = null) {
        this.elements.employeeForm.reset();
        if (employee) {
            this.elements.employeeModalTitle.textContent = 'Edit Employee';
            document.getElementById('employee-id').value = employee.id;
            document.getElementById('employee-name').value = employee.name;
            document.getElementById('employee-role').value = employee.role || 'Agent';
            document.getElementById('joining-date').value = employee.joiningDate;
            document.getElementById('dob').value = employee.dob;
            document.getElementById('allowance').value = employee.allowance;
        } else {
            this.elements.employeeModalTitle.textContent = 'Add New Employee';
            document.getElementById('employee-id').value = '';
            document.getElementById('employee-role').value = 'Agent';
        }
        this.openModal(this.elements.employeeModal);
    },
    
    populateLeaveTypeSelect(targetEl = document.getElementById('leave-type')) {
        targetEl.innerHTML = this.state.leaveTypes.map(type => `<option value="${type.name}">${type.name}</option>`).join('');
    },

    populateLeaveTypeFilter() {
        const select = this.elements.filters.leaveType;
        select.innerHTML = `<option value="all">All Leave Types</option>` + this.state.leaveTypes.map(type => `<option value="${type.name}">${type.name}</option>`).join('');
    },

    async handleHolidayFormSubmit(e) {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        submitBtn.disabled = true;

        const id = document.getElementById('holiday-id').value;
        const leaveType = this.elements.holidayFormInputs.leaveType.value;
        const startDateStr = this.elements.holidayFormInputs.startDate.value;
        let endDateStr = leaveType === 'Half Day' ? startDateStr : this.elements.holidayFormInputs.endDate.value;
        
        const newStart = this.parseDateUTC(startDateStr);
        const newEnd = this.parseDateUTC(endDateStr);

        if (newStart > newEnd) { 
            this.elements.dateError.classList.remove('hidden'); 
            submitBtn.disabled = false; 
            return; 
        }

        try {
            const holidaysCollection = this._getCollectionRef('holidays');
            if(!holidaysCollection) {
                this.showToast("Error: Could not access database.");
                return;
            }
            
            for (const employeeId of this.state.selectedEmployees) {
                const holidayData = { 
                    employeeId, 
                    leaveType, 
                    startDate: startDateStr, 
                    endDate: endDateStr,
                    destination: this.elements.holidayFormInputs.destination.value,
                    notes: this.elements.holidayFormInputs.leaveNotes.value,
                    status: this.elements.holidayFormInputs.preApprovedToggle.checked ? 'Approved' : 'Pending'
                };
                
                if (id && this.state.selectedEmployees.length === 1) {
                    await updateDoc(doc(holidaysCollection, id), holidayData);
                } else {
                    await addDoc(holidaysCollection, holidayData);
                }
            }

            this.showToast(id ? 'Holiday updated successfully.' : 'Holiday(s) added successfully.');
            this.closeModal(this.elements.holidayModal);

        } catch (error) {
            console.error("Error saving holiday:", error);
            this.showToast("Failed to save holiday. Please try again.");
        } finally {
            submitBtn.disabled = false;
        }
    },
    
    async handleEmployeeFormSubmit(e) {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        submitBtn.disabled = true;
        const id = document.getElementById('employee-id').value;
        const employeeData = { 
            name: document.getElementById('employee-name').value, 
            role: document.getElementById('employee-role').value,
            joiningDate: document.getElementById('joining-date').value, 
            dob: document.getElementById('dob').value, 
            allowance: parseInt(document.getElementById('allowance').value) 
        };
        const pictureFile = document.getElementById('employee-picture').files[0];
        if (pictureFile) {
            employeeData.picture = await this.compressImage(pictureFile);
        }

        try {
            const employeesCollection = this._getCollectionRef('employees');
             if(!employeesCollection) {
                this.showToast("Error: Could not access database.");
                return;
            }
            if (id) {
                const employeeDocRef = doc(employeesCollection, id);
                if (!pictureFile) {
                    const existingEmployee = this.state.employees.find(a => a.id === id);
                    employeeData.picture = existingEmployee.picture || '';
                }
                await updateDoc(employeeDocRef, employeeData);
                this.showToast('Employee updated successfully.');
            } else {
                await addDoc(employeesCollection, employeeData);
                this.showToast('Employee added successfully.');
            }
            this.closeModal(this.elements.employeeModal);
        } catch (error) {
            console.error("Error saving employee:", error);
            this.showToast("Failed to save employee. Please try again.");
        } finally {
            submitBtn.disabled = false;
        }
    },

    async handleHolidayAction(button, id) {
        const holiday = this.state.holidays.find(h => h.id == id);
        if (!holiday) return;
        const employeeName = this.getEmployeeName(holiday.employeeId);
        const collectionRef = this._getCollectionRef('holidays');
        if(!collectionRef) return;
        const holidayDocRef = doc(collectionRef, id);

        if (button.classList.contains('delete-btn')) {
            this.openConfirmationModal(`Are you sure you want to delete this holiday for ${employeeName}?`, async () => {
                await deleteDoc(holidayDocRef);
                this.showToast('Holiday deleted.');
            });
            return;
        } 
        else if (button.classList.contains('edit-btn')) { this.openHolidayModal(holiday); return; } 
        else if (button.classList.contains('approve-btn') || button.classList.contains('deny-btn')) {
            const itemElement = button.closest('.request-item, tr, .holiday-card');
            if(itemElement) itemElement.classList.add('removing');

            setTimeout(async () => {
                try {
                    const newStatus = button.classList.contains('approve-btn') ? 'Approved' : 'Denied';
                    await updateDoc(holidayDocRef, { status: newStatus });
                    this.showToast(`Request ${newStatus.toLowerCase()}.`);
                } catch (error) {
                    console.error("Error updating holiday status:", error);
                    this.showToast("Failed to update status.");
                    if(itemElement) itemElement.classList.remove('removing');
                }
            }, 300);
            return;
        }
    },

    handleEmployeeAction(button, id) {
        const employee = this.state.employees.find(a => a.id == id);
        if (!employee) return;
        if (button.classList.contains('employee-delete-btn')) {
            this.openConfirmationModal(`This will delete ${employee.name} and all their associated holidays. This action cannot be undone.`, async () => {
                const holidaysCollection = this._getCollectionRef('holidays');
                const employeesCollection = this._getCollectionRef('employees');
                if(!holidaysCollection || !employeesCollection) return;

                const holidaysQuery = query(holidaysCollection, where("employeeId", "==", id));
                const holidaysSnapshot = await getDocs(holidaysQuery);
                const batch = writeBatch(db);
                holidaysSnapshot.forEach(holidayDoc => {
                    batch.delete(doc(holidaysCollection, holidayDoc.id));
                });
                batch.delete(doc(employeesCollection, id));
                await batch.commit();
                this.showToast(`${employee.name} has been deleted.`);
            });
        } else if (button.classList.contains('employee-edit-btn')) { this.openEmployeeModal(employee); }
    },

    handleGlobalSearch(e) {
        const searchTerm = e.target.value;
        if (this.state.currentView !== 'all-holidays') { this.switchView('all-holidays'); }
        this.elements.filters.search.value = searchTerm;
        this.renderAllHolidaysView();
    },
    
    checkHolidayCollision() {
        if(this.state.selectedEmployees.length === 0) {
            this.elements.holidayFormInputs.collisionWarning.classList.add('hidden');
            return;
        }
        
        const staffEmployeesSelected = this.state.employees.filter(e => this.state.selectedEmployees.includes(e.id) && e.role === 'Staff');

        if (staffEmployeesSelected.length === 0) {
            this.elements.holidayFormInputs.collisionWarning.classList.add('hidden');
            return;
        }

        const startStr = this.elements.holidayFormInputs.startDate.value;
        const endStr = this.elements.holidayFormInputs.endDate.value;
        if (!startStr || !endStr) return;

        const start = this.parseDateUTC(startStr);
        const end = this.parseDateUTC(endStr);
        
        const overlappingHolidays = this.state.holidays.filter(h => {
            const holidayEmployee = this.state.employees.find(e => e.id === h.employeeId);
            if (h.status !== 'Approved' || !holidayEmployee || holidayEmployee.role !== 'Staff') return false;
            if (this.state.selectedEmployees.includes(h.employeeId)) return false;

            const hStart = this.parseDateUTC(h.startDate);
            const hEnd = this.parseDateUTC(h.endDate);
            return (start <= hEnd && end >= hStart);
        });

        if (overlappingHolidays.length > 0) {
            const employeeNames = [...new Set(overlappingHolidays.map(h => this.getEmployeeName(h.employeeId)))].join(', ');
            this.elements.holidayFormInputs.collisionText.textContent = `Warning: This overlaps with leave for other Staff: ${employeeNames}.`;
            this.elements.holidayFormInputs.collisionWarning.classList.remove('hidden');
        } else {
            this.elements.holidayFormInputs.collisionWarning.classList.add('hidden');
        }
        lucide.createIcons();
    },

    showToast(message, duration = 3000) {
        this.elements.toast.message.textContent = message;
        this.elements.toast.container.classList.add('visible');
        setTimeout(() => {
            this.elements.toast.container.classList.remove('visible');
        }, duration);
    },

    exportToCsv(filename, headers, rows) {
        const universalBOM = "\uFEFF";
        const processRow = (row) => row.map(val => `"${String(val).replace(/"/g, '""')}"`).join(',');
        const csvContent = "data:text/csv;charset=utf-8," + universalBOM + [headers, ...rows].map(processRow).join('\n');
        const link = document.createElement("a"); link.setAttribute("href", encodeURI(csvContent)); link.setAttribute("download", filename);
        document.body.appendChild(link); link.click(); document.body.removeChild(link);
    },

    addNotification(message) {
        this.state.notifications.unshift({ id: Date.now(), message, timestamp: new Date().toISOString() });
        if (this.state.notifications.length > 20) this.state.notifications.pop();
        this.state.unreadNotifications = true;
        this.updateNotificationDot();
        localStorage.setItem('holiday_tracker_notifications', JSON.stringify(this.state.notifications));
    },

    updateNotificationDot() {
        this.elements.notifications.dot.classList.toggle('hidden', !this.state.unreadNotifications);
    },

    renderNotifications() {
        if (this.state.notifications.length === 0) {
            this.elements.notifications.list.innerHTML = `<p class="text-sm" style="color: var(--text-secondary);">No new notifications.</p>`;
            return;
        }
        this.elements.notifications.list.innerHTML = this.state.notifications.map(n => `
            <div class="p-2 rounded-lg hover:bg-gray-500/10">
                <p class="text-sm">${n.message}</p>
                <p class="text-xs mt-1" style="color: var(--text-tertiary);">${this.formatTimeAgo(n.timestamp)}</p>
            </div>`).join('');
    },

    toggleNotificationPanel() {
        this.elements.notifications.panel.classList.toggle('hidden');
        if (!this.elements.notifications.panel.classList.contains('hidden')) {
            this.renderNotifications();
            this.state.unreadNotifications = false;
            this.updateNotificationDot();
            localStorage.setItem('holiday_tracker_notifications', JSON.stringify(this.state.notifications));
        }
    },

    openEmployeeDetailsModal(employeeId) {
        const employee = this.state.employees.find(a => a.id == employeeId);
        if (!employee) return;
        this.elements.employeeDetailsContent.dataset.employeeId = employeeId;
        
        this.elements.buttons.addLeaveForEmployee.onclick = () => {
            this.closeModal(this.elements.employeeDetailsModal);
            this.openHolidayModal();
            setTimeout(() => {
                this.state.selectedEmployees = [employeeId];
                this.renderEmployeeSelectionList();
                this.renderSelectedEmployeeTags();
            }, 100);
        };

        const taken = this.state.holidays.filter(h => h.employeeId == employee.id && h.status === 'Approved').reduce((acc, h) => acc + this.getLeaveDuration(h.startDate, h.endDate), 0);
        const pending = this.state.holidays.filter(h => h.employeeId == employee.id && h.status === 'Pending').reduce((acc, h) => acc + this.getLeaveDuration(h.startDate, h.endDate), 0);
        const totalAllowance = employee.allowance;
        const available = totalAllowance - taken - pending;

        const recentHolidays = this.state.holidays.filter(h => h.employeeId == employee.id).sort((a, b) => this.parseDateUTC(b.startDate) - this.parseDateUTC(a.startDate)).slice(0, 5);
        const holidayListHtml = recentHolidays.length > 0 ? recentHolidays.map(h => `
            <li class="flex justify-between items-center py-2 border-b" style="border-color: var(--border-primary);">
                <div>
                    <p class="font-medium">${h.leaveType}</p>
                    <p class="text-sm" style="color: var(--text-secondary);">${this.formatDate(h.startDate)} - ${this.formatDate(h.endDate)}</p>
                    ${h.notes ? `<p class="text-xs mt-1 italic" style="color: var(--text-tertiary);">"${h.notes}"</p>` : ''}
                </div>
                <span class="px-3 py-1 inline-flex text-xs leading-5 font-semibold rounded-full" style="background-color: var(--status-${h.status.toLowerCase()}-bg); color: var(--status-${h.status.toLowerCase()});">${h.status}</span>
            </li>`).join('') : '<p class="text-sm" style="color: var(--text-secondary);">No recent holiday records.</p>';
        
        const content = `
            <div class="flex flex-col sm:flex-row items-center gap-6 mb-6">
                <img class="h-24 w-24 rounded-full object-cover" src="${employee.picture || 'https://placehold.co/96x96/e2e8f0/64748b?text=A'}" alt="">
                <div>
                    <h2 class="text-2xl font-bold text-center sm:text-left">${employee.name}</h2>
                    <p class="text-md text-center sm:text-left font-semibold" style="color: var(--accent-color);">${employee.role || 'Agent'}</p>
                    <p class="text-md text-center sm:text-left" style="color: var(--text-secondary);">Joined: ${this.formatDate(employee.joiningDate)}</p>
                     <p class="text-md text-center sm:text-left" style="color: var(--text-secondary);">Birthday: ${this.formatDate(employee.dob)}</p>
                </div>
            </div>
            <h3 class="text-lg font-semibold mb-2">Leave Allowance</h3>
            ${this.renderAllowanceMeter(taken, totalAllowance)}
            <div class="grid grid-cols-4 gap-4 text-center my-4">
                 <div><div class="font-bold text-xl">${totalAllowance}</div><div class="text-xs" style="color: var(--text-secondary);">Total</div></div>
                 <div><div class="font-bold text-xl">${taken}</div><div class="text-xs" style="color: var(--text-secondary);">Taken</div></div>
                 <div><div class="font-bold text-xl">${pending}</div><div class="text-xs" style="color: var(--text-secondary);">Pending</div></div>
                 <div><div class="font-bold text-xl" style="color: var(--accent-color);">${available}</div><div class="text-xs" style="color: var(--text-secondary);">Available</div></div>
            </div>
            <h3 class="text-lg font-semibold mb-2">Recent Holidays</h3>
            <ul class="space-y-2">${holidayListHtml}</ul>
        `;
        this.elements.employeeDetailsContent.innerHTML = content;
        lucide.createIcons();
        this.openModal(this.elements.employeeDetailsModal);
    },

    parseDateUTC(dateStr) {
        if (!dateStr) return null;
        const [year, month, day] = dateStr.split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, day));
    },

    formatDate(dateStr) { 
        if (!dateStr) return 'N/A';
        return this.parseDateUTC(dateStr).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); 
    },
    
    formatTimeAgo(timestamp) {
        const now = new Date();
        const seconds = Math.floor((now - new Date(timestamp)) / 1000);
        if (seconds < 10) return "just now";
        let interval = seconds / 31536000;
        if (interval > 1) return Math.floor(interval) + " years ago";
        interval = seconds / 2592000;
        if (interval > 1) return Math.floor(interval) + " months ago";
        interval = seconds / 86400;
        if (interval > 1) return Math.floor(interval) + " days ago";
        interval = seconds / 3600;
        if (interval > 1) return Math.floor(interval) + " hours ago";
        interval = seconds / 60;
        if (interval > 1) return Math.floor(interval) + " minutes ago";
        return Math.floor(seconds) + " seconds ago";
    },

    getLeaveDuration(start, end) {
        const startDate = this.parseDateUTC(start);
        const endDate = this.parseDateUTC(end);
        if (!startDate || !endDate || endDate < startDate) return 0;
        
        let count = 0;
        let current = new Date(startDate);
        const publicHolidayDates = new Set(this.state.publicHolidays.map(ph => this.parseDateUTC(ph.date).getTime()));

        while (current <= endDate) {
            const day = current.getUTCDay();
            if (day !== 0 && day !== 6 && !publicHolidayDates.has(current.getTime())) {
                count++;
            }
            current.setUTCDate(current.getUTCDate() + 1);
        }
        return count;
    },

    getTotalLeaveDuration(start, end) {
        const startDate = this.parseDateUTC(start);
        const endDate = this.parseDateUTC(end);
        if (endDate < startDate) return 0;
        const diffTime = Math.abs(endDate - startDate);
        return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    },

    getEmployeeName(employeeId, source = this.state.employees) { 
        return source.find(a => a.id == employeeId)?.name || 'Unknown Employee'; 
    },

    getHolidayStatus(holiday) {
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const startDate = this.parseDateUTC(holiday.startDate);
        const endDate = this.parseDateUTC(holiday.endDate);
        const isOnLeave = holiday.status === 'Approved' && today >= startDate && today <= endDate;

        if (isOnLeave) {
            return {
                statusText: 'On Leave',
                statusStyle: `background-color: var(--status-on-leave-bg); color: var(--status-on-leave);`
            };
        }
        const statusKey = holiday.status ? holiday.status.toLowerCase() : 'pending';
        return {
            statusText: holiday.status,
            statusStyle: `background-color: var(--status-${statusKey}-bg); color: var(--status-${statusKey});`
        };
    },

    async fetchPublicHolidays() {
        const countryCode = 'AE'; 
        const btn = this.elements.settings.fetchPublicHolidaysBtn;
        btn.disabled = true;
        this.showToast(`Fetching holidays for UAE...`);

        const manualUAEHolidays = [
            // 2024
            { name: "New Year's Day", date: "2024-01-01" }, { name: "Eid Al Fitr", date: "2024-04-10" }, { name: "Eid Al Fitr Holiday", date: "2024-04-11" }, { name: "Eid Al Fitr Holiday", date: "2024-04-12" }, { name: "Arafat Day", date: "2024-06-16" }, { name: "Eid Al Adha", date: "2024-06-17" }, { name: "Eid Al Adha Holiday", date: "2024-06-18" }, { name: "Islamic New Year", date: "2024-07-07" }, { name: "Prophet Muhammad's Birthday", date: "2024-09-15" }, { name: "Commemoration Day", date: "2024-12-01" }, { name: "National Day", date: "2024-12-02" }, { name: "National Day Holiday", date: "2024-12-03" },
            // 2025
            { name: 'New Year Day', date: '2025-01-01' }, { name: 'Eid Al Fitr', date: '2025-03-31' }, { name: 'Eid Al Fitr Holiday', date: '2025-04-01' }, { name: 'Eid Al Fitr Holiday', date: '2025-04-02' }, { name: 'Arafat Day', date: '2025-06-06' }, { name: 'Eid Al Adha', date: '2025-06-07' }, { name: 'Eid Al Adha Holiday', date: '2025-06-08' }, { name: 'Islamic New Year', date: '2025-06-26' }, { name: 'Prophet Muhammads Birthday', date: '2025-09-04' }, { name: 'Commemoration Day', date: '2025-12-01' }, { name: 'National Day', date: '2025-12-02' }, { name: 'National Day Holiday', date: '2025-12-03' },
        ];

        try {
            const currentYear = new Date().getFullYear();
            const response = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${currentYear}/${countryCode}`);
            if(!response.ok) throw new Error(`API fetch failed with status: ${response.status}`);
            const holidays = await response.json();
            await this.addPublicHolidays(holidays);

        } catch (error) {
            console.error("Failed to fetch public holidays, using manual list:", error);
            this.showToast("API failed. Using built-in holiday list for UAE.");
            await this.addPublicHolidays(manualUAEHolidays);
        } finally {
            btn.disabled = false;
        }
    },

    async addPublicHolidays(holidays) {
        const existingDates = new Set(this.state.publicHolidays.map(h => h.date));
        let addedCount = 0;
        const batch = writeBatch(db);
        const collectionRef = this._getCollectionRef('publicHolidays');
        if (!collectionRef) return;

        for (const holiday of holidays) {
            if (!existingDates.has(holiday.date)) {
                const newHolidayRef = doc(collectionRef);
                batch.set(newHolidayRef, { name: holiday.name, date: holiday.date, archived: false });
                addedCount++;
            }
        }
        if (addedCount > 0) {
            await batch.commit();
        }
        this.showToast(`Added ${addedCount} new public holidays.`);
        await this.archiveOldPublicHolidays();
    },

    async archiveOldPublicHolidays() {
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const batch = writeBatch(db);
        let archivedCount = 0;
        const collectionRef = this._getCollectionRef('publicHolidays');
        if (!collectionRef) return;

        this.state.publicHolidays.forEach(ph => {
            if (!ph.archived && this.parseDateUTC(ph.date) < today) {
                const docRef = doc(collectionRef, ph.id);
                batch.update(docRef, { archived: true });
                archivedCount++;
            }
        });
        if (archivedCount > 0) {
            await batch.commit();
            this.showToast(`Archived ${archivedCount} past public holidays.`);
        }
    },

    handlePublicHolidayAction(button, id) {
        const collectionRef = this._getCollectionRef('publicHolidays');
        if (!collectionRef) return;
        if (button.classList.contains('delete-public-holiday-btn')) {
            this.openConfirmationModal('Are you sure you want to delete this public holiday?', async () => {
                await deleteDoc(doc(collectionRef, id));
                this.showToast('Public holiday deleted.');
            });
        } else if (button.classList.contains('edit-public-holiday-btn')) {
            const holiday = this.state.publicHolidays.find(ph => ph.id === id);
            this.openPublicHolidayModal(holiday);
        }
    },
    
    async handlePublicHolidayEdit(e) {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        submitBtn.disabled = true;
        const id = document.getElementById('public-holiday-id').value;
        const name = document.getElementById('public-holiday-name').value;
        const date = document.getElementById('public-holiday-date').value;
        const collectionRef = this._getCollectionRef('publicHolidays');
        if (!collectionRef) {
            this.showToast('Error: Could not access database.');
            submitBtn.disabled = false;
            return;
        };

        if (name && date) {
            try {
                if (id) {
                    await updateDoc(doc(collectionRef, id), { name, date });
                    this.showToast('Public holiday updated.');
                } else {
                    await addDoc(collectionRef, { name, date, archived: false });
                    this.showToast('Public holiday added.');
                }
                this.closeModal(this.elements.publicHolidayModal);
            } catch (error) {
                this.showToast('Failed to save holiday.');
                console.error(error);
            } finally {
                submitBtn.disabled = false;
            }
        }
    },

    renderUpcomingPublicHolidays() {
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const upcoming = this.state.publicHolidays
            .filter(ph => !ph.archived && this.parseDateUTC(ph.date) >= today)
            .sort((a,b) => this.parseDateUTC(a.date) - this.parseDateUTC(b.date))
            .slice(0, 5);
        if (upcoming.length === 0) { 
            this.elements.lists.upcomingPublicHolidays.innerHTML = this.getEmptyStateSVG('No upcoming public holidays.');
            return; 
        }
        this.elements.lists.upcomingPublicHolidays.innerHTML = upcoming.map(ph => `<div class="card p-4 flex items-center justify-between"><div class="flex items-center gap-3"><i data-lucide="calendar-check" class="w-5 h-5 text-purple-500"></i><div><p class="font-semibold">${ph.name}</p></div></div><div class="text-sm font-medium" style="color: var(--text-secondary);">${this.parseDateUTC(ph.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</div></div>`).join('');
    },
    
    renderUpcomingHolidays() {
        const today = this.parseDateUTC(new Date().toISOString().split('T')[0]);
        const upcoming = this.state.holidays
            .filter(h => h.status === 'Approved' && this.parseDateUTC(h.startDate) > today)
            .sort((a,b) => this.parseDateUTC(a.startDate) - this.parseDateUTC(b.startDate))
            .slice(0, 9);
        if (upcoming.length === 0) { 
            this.elements.lists.upcomingHolidays.innerHTML = `<div class="col-span-full">${this.getEmptyStateSVG('No upcoming holidays booked.')}</div>`;
            return; 
        }
        this.elements.lists.upcomingHolidays.innerHTML = upcoming.map(h => {
            const employee = this.state.employees.find(a => a.id === h.employeeId);
            if (!employee) return '';
            const destinationHTML = h.destination ? `<span class="mx-2" style="color: var(--border-primary);">|</span><i data-lucide="map-pin" class="w-4 h-4 mr-1"></i><span>${h.destination}</span>` : '';
            const verb = h.leaveType === 'Sick Leave' ? 'Off On' : 'Departing';
            return `
                <div class="p-5 rounded-lg" style="background-color: var(--bg-tertiary);">
                    <div class="flex items-center justify-between">
                        <div class="flex items-center gap-3">
                            <img class="h-10 w-10 rounded-full object-cover" src="${employee?.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                            <div>
                                <p class="font-bold text-lg">${this.getEmployeeName(h.employeeId)}</p>
                                <div class="flex items-center text-sm" style="color: var(--text-secondary);">
                                    <span>${h.leaveType}</span>${destinationHTML}
                                </div>
                            </div>
                        </div>
                        <div class="text-right">
                            <p class="font-semibold">${verb}</p>
                            <p class="font-bold" style="color: var(--accent-color);">${this.formatDate(h.startDate)}</p>
                        </div>
                    </div>
                </div>`;
        }).join('');
    },

    readFileAsDataURL(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    },

    async handleLogin(e) {
        e.preventDefault();
        const submitBtn = e.target.querySelector('button[type="submit"]');
        submitBtn.disabled = true;
        const email = document.getElementById('email').value;
        const password = document.getElementById('password').value;
        try {
            await signInWithEmailAndPassword(auth, email, password);
            this.elements.loginError.classList.add('hidden');
        } catch (error) {
            this.elements.loginError.textContent = "Invalid email or password.";
            this.elements.loginError.classList.remove('hidden');
        } finally {
            submitBtn.disabled = false;
        }
    },

    populateMonthFilter() {
        const months = ["All Months", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
        this.elements.filters.month.innerHTML = months.map((month, index) => `<option value="${index === 0 ? 'all' : index - 1}">${month}</option>`).join('');
    },

    handleStatsCardClick(e) {
        const card = e.target.closest('.card[data-filter-status], .card[data-view]');
        if (!card) return;

        const view = card.dataset.view;
        const filterStatus = card.dataset.filterStatus;

        if (view === 'employees') {
            this.switchView('employees');
        } else if (filterStatus) {
            this.clearAllHolidaysFilters();
            this.state.filters.timePeriod = 'all'; 
            if (filterStatus === 'Upcoming') {
                this.state.filters.status = 'Approved';
                this.state.filters.timePeriod = 'future';
            } else {
                this.state.filters.status = filterStatus;
            }
            this.switchView('all-holidays');
        }
    },

    parseCsvLine(line) {
        const result = [];
        let current = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (char === '"') {
                inQuotes = !inQuotes;
            } else if (char === ',' && !inQuotes) {
                result.push(current.trim());
                current = '';
            } else {
                current += char;
            }
        }
        result.push(current.trim());
        return result;
    },

    parseImportDate(dateStr) {
        if (!dateStr) return null;
        let parts;
        if (dateStr.includes('/')) {
            parts = dateStr.split('/');
            if (parts.length !== 3) return null;
            return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
        } else if (dateStr.includes('-')) {
            parts = dateStr.split('-');
             if (parts.length !== 3) return null;
            return dateStr;
        }
        return null;
    },

    async handleEmployeeImport(e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = async (event) => {
            const csv = event.target.result;
            const lines = csv.split('\n').slice(1); 
            const collectionRef = this._getCollectionRef('employees');
            if (!collectionRef) return;
            
            let successCount = 0;
            let duplicateCount = 0;
            let errorCount = 0;

            for (const line of lines) {
                if (line.trim() === '') continue;
                const [name, joiningDateStr, dobStr] = this.parseCsvLine(line);
                
                if (name && joiningDateStr && dobStr) {
                    const trimmedName = name.trim();
                    const joiningDate = this.parseImportDate(joiningDateStr.trim());
                    const dob = this.parseImportDate(dobStr.trim());

                    if (!joiningDate || !dob) {
                        errorCount++;
                        continue;
                    }

                    const existing = this.state.employees.find(emp => emp.name.toLowerCase() === trimmedName.toLowerCase());
                    if (existing) {
                        duplicateCount++;
                        continue;
                    }

                    const newEmployee = {
                        name: trimmedName,
                        joiningDate: joiningDate,
                        dob: dob,
                        allowance: 25,
                        picture: '',
                        role: 'Agent'
                    };
                    await addDoc(collectionRef, newEmployee);
                    successCount++;
                } else {
                    errorCount++;
                }
            }
            this.elements.importResults.innerHTML = `
                <p class="flex items-center text-green-600"><i data-lucide="check-circle" class="w-4 h-4 mr-2"></i>Successfully imported: ${successCount}</p>
                <p class="flex items-center text-yellow-600"><i data-lucide="skip-forward" class="w-4 h-4 mr-2"></i>Duplicates skipped: ${duplicateCount}</p>
                <p class="flex items-center text-red-600"><i data-lucide="alert-triangle" class="w-4 h-4 mr-2"></i>Rows with errors: ${errorCount}</p>
            `;
            lucide.createIcons();
            this.openModal(this.elements.importModal);
        };
        reader.readAsText(file);
        e.target.value = '';
    },

    toggleHolidayFormFields() {
        const leaveType = this.elements.holidayFormInputs.leaveType.value;
        const endContainer = this.elements.holidayFormInputs.endDateContainer;

        if (leaveType === 'Half Day') {
            endContainer.classList.add('hidden');
            this.elements.holidayFormInputs.endDate.required = false;
        } else {
            endContainer.classList.remove('hidden');
            this.elements.holidayFormInputs.endDate.required = true;
        }
    },
     
    checkVersion() {
        const lastVersion = localStorage.getItem('holiday_tracker_version');
        if (lastVersion !== this.state.currentVersion) {
            this.openModal(this.elements.changelogModal);
        }
    },

    clearAllHolidaysFilters() {
        this.state.filters = { leaveType: 'all', status: 'all', month: 'all', timePeriod: 'all', employeeRole: 'all', holidayRole: 'all' };
        this.elements.filters.search.value = '';
        this.state.pagination.currentPage = 1;
        this.renderAllHolidaysView();
    },

    handleEmployeeRoleToggle(e) {
        const button = e.target.closest('.toggle-btn');
        if (!button) return;
        this.state.filters.employeeRole = button.dataset.role;
        this.elements.filters.employeeRoleToggles.querySelectorAll('.toggle-btn').forEach(btn => btn.classList.remove('active'));
        button.classList.add('active');
        this.renderEmployeeList();
    },

    viewAllFiltered(filter) {
        this.clearAllHolidaysFilters(); 
        if (filter === 'On Leave') {
            this.state.filters.status = 'On Leave';
        } else if (filter === 'Upcoming') {
            this.state.filters.status = 'Approved';
            this.state.filters.timePeriod = 'future';
        }
        this.switchView('all-holidays');
    },

    openAllPublicHolidaysModal() {
        this.elements.allPublicHolidaysList.innerHTML = this.state.publicHolidays
            .sort((a,b) => this.parseDateUTC(b.date) - this.parseDateUTC(a.date))
            .map(ph => `
                <div class="public-holiday-item p-3 rounded-lg flex justify-between items-center ${ph.archived ? 'opacity-50' : ''}" style="background-color: var(--bg-tertiary);" data-id="${ph.id}">
                    <div>
                        <p class="font-semibold">${ph.name}</p>
                        <p class="text-sm" style="color: var(--text-secondary);">${this.formatDate(ph.date)}</p>
                    </div>
                    ${ph.archived ? '<span class="text-xs font-semibold" style="color: var(--text-tertiary);">ARCHIVED</span>' : '<div class="actions flex"><button class="edit-public-holiday-btn p-1 text-gray-500 hover:text-blue-600"><i data-lucide="file-pen-line" class="w-4 h-4"></i></button><button class="delete-public-holiday-btn p-1 text-gray-500 hover:text-red-600"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div>'}
                </div>
            `).join('');
        lucide.createIcons();
        this.openModal(this.elements.allPublicHolidaysModal);
    },

    openPublicHolidayModal(holiday = null) {
        this.elements.publicHolidayForm.reset();
        const titleEl = this.elements.publicHolidayModalTitle;
        const idInput = document.getElementById('public-holiday-id');
        const nameInput = document.getElementById('public-holiday-name');
        const dateInput = document.getElementById('public-holiday-date');

        if (holiday) {
            titleEl.textContent = 'Edit Public Holiday';
            idInput.value = holiday.id;
            nameInput.value = holiday.name;
            dateInput.value = holiday.date;
        } else {
            titleEl.textContent = 'Add New Public Holiday';
            idInput.value = '';
        }
        this.openModal(this.elements.publicHolidayModal);
    },

    generateDailyNotifications() {
        const today = new Date().toISOString().split('T')[0];
        const lastCheck = localStorage.getItem('last_notification_check');

        if (lastCheck === today) return;

        const todayUTC = this.parseDateUTC(today);
        const tomorrowUTC = new Date(todayUTC);
        tomorrowUTC.setUTCDate(todayUTC.getUTCDate() + 1);

        this.state.holidays.forEach(h => {
            const returnDate = new Date(this.parseDateUTC(h.endDate));
            returnDate.setUTCDate(returnDate.getUTCDate() + 1);
            const nextWorkingDay = this.getNextWorkingDay(returnDate);
            if (nextWorkingDay.getTime() === todayUTC.getTime()) {
                this.addNotification(`${this.getEmployeeName(h.employeeId)} is back from leave today.`);
            }
        });

        this.state.holidays.forEach(h => {
            if (h.status === 'Approved' && this.parseDateUTC(h.startDate).getTime() === tomorrowUTC.getTime()) {
                this.addNotification(`${this.getEmployeeName(h.employeeId)}'s leave starts tomorrow.`);
            }
        });

        this.state.employees.forEach(e => {
            if (!e.dob) return;
            const dob = this.parseDateUTC(e.dob);
            const todayMonth = todayUTC.getUTCMonth();
            const todayDate = todayUTC.getUTCDate();
            const tomorrowMonth = tomorrowUTC.getUTCMonth();
            const tomorrowDate = tomorrowUTC.getUTCDate();
            const dobMonth = dob.getUTCMonth();
            const dobDate = dob.getUTCDate();

            if (dobMonth === todayMonth && dobDate === todayDate) {
                this.addNotification(`It's ${e.name}'s birthday today!`);
            } else if (dobMonth === tomorrowMonth && dobDate === tomorrowDate) {
                this.addNotification(`${e.name}'s birthday is tomorrow.`);
            }
        });

        localStorage.setItem('last_notification_check', today);
    },

    openCalendarDayModal(dateStr) {
        const date = this.parseDateUTC(dateStr);
        this.elements.calendarDayModalTitle.textContent = this.formatDate(dateStr);
        
        const onLeaveToday = this.state.holidays.filter(h => h.status === 'Approved' && date >= this.parseDateUTC(h.startDate) && date <= this.parseDateUTC(h.endDate));
        const publicHolidayToday = this.state.publicHolidays.find(ph => !ph.archived && this.parseDateUTC(ph.date).getTime() === date.getTime());

        let content = '';
        if(publicHolidayToday) {
            content += `<div class="p-3 rounded-lg" style="background-color: var(--status-upcoming-bg);"><p class="font-semibold" style="color: var(--status-upcoming);">${publicHolidayToday.name}</p></div>`;
        }
        if(onLeaveToday.length > 0) {
            content += onLeaveToday.map(h => {
                const employee = this.state.employees.find(e => e.id === h.employeeId);
                return `<div class="p-3 rounded-lg flex items-center gap-3 cursor-pointer hover:bg-gray-500/10" style="background-color: var(--bg-tertiary);" data-employee-id="${employee.id}">
                            <img class="h-8 w-8 rounded-full object-cover" src="${employee?.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                            <div>
                                <p class="font-semibold">${employee.name}</p>
                                <p class="text-sm" style="color: var(--text-secondary);">${h.leaveType}</p>
                            </div>
                        </div>`;
            }).join('');
        }

        if (!content) {
            content = `<p class="text-center" style="color: var(--text-secondary);">No events on this day.</p>`;
        }

        this.elements.calendarDayModalContent.innerHTML = content;
        this.openModal(this.elements.calendarDayModal);
    },

    getEmptyStateSVG(text) {
        return `<div class="text-center py-8">
                    <svg class="mx-auto h-12 w-12" style="color: var(--border-primary);" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
                    <p class="mt-4 text-sm font-medium" style="color: var(--text-secondary);">${text}</p>
                </div>`;
    },

    renderDynamicHeader() {
        if (!auth.currentUser) return;
        this.renderAdminProfile();
        const now = new Date();
        const hours = now.getHours();
        let greeting = "Good morning";
        if (hours >= 12 && hours < 18) {
            greeting = "Good afternoon";
        } else if (hours >= 18) {
            greeting = "Good evening";
        }
        
        const adminName = auth.currentUser.displayName || "Admin";
        this.elements.dynamicHeader.header.textContent = `${greeting}, ${adminName}`;
        this.elements.dynamicHeader.dateDisplay.textContent = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    },

    handleSelectAllHolidays(e) {
        const isChecked = e.target.checked;
        const checkboxes = this.elements.lists.allHolidays.querySelectorAll('.holiday-checkbox:not(:disabled)');
        
        this.state.selectedHolidays = [];
        checkboxes.forEach(checkbox => {
            checkbox.checked = isChecked;
            if (isChecked) {
                this.state.selectedHolidays.push(checkbox.value);
            }
        });
        this.renderBulkActionBar();
    },

    handleHolidayCheckboxChange(e) {
        if (!e.target.classList.contains('holiday-checkbox')) return;
        
        const id = e.target.value;
        if (e.target.checked) {
            if (!this.state.selectedHolidays.includes(id)) {
                this.state.selectedHolidays.push(id);
            }
        } else {
            this.state.selectedHolidays = this.state.selectedHolidays.filter(holidayId => holidayId !== id);
        }
        this.renderBulkActionBar();
    },

    renderBulkActionBar() {
        const count = this.state.selectedHolidays.length;
        if (count > 0) {
            this.elements.bulkActions.bar.classList.remove('hidden');
            this.elements.bulkActions.count.textContent = `${count} selected`;
        } else {
            this.elements.bulkActions.bar.classList.add('hidden');
        }
        const allCheckboxes = this.elements.lists.allHolidays.querySelectorAll('.holiday-checkbox:not(:disabled)');
        const allSelected = allCheckboxes.length > 0 && this.state.selectedHolidays.length === allCheckboxes.length;
        this.elements.bulkActions.selectAllCheckbox.checked = allSelected;
    },
    
    async handleBulkUpdate(status) {
        if (this.state.selectedHolidays.length === 0) return;
        
        const batch = writeBatch(db);
        const collectionRef = this._getCollectionRef('holidays');
        if(!collectionRef) return;

        this.state.selectedHolidays.forEach(id => {
            const holidayRef = doc(collectionRef, id);
            batch.update(holidayRef, { status });
        });

        try {
            await batch.commit();
            this.showToast(`${this.state.selectedHolidays.length} requests updated to ${status}.`);
            this.state.selectedHolidays = [];
            this.elements.bulkActions.selectAllCheckbox.checked = false;
            this.renderBulkActionBar();
            this.renderAllHolidaysView();
        } catch (error) {
            console.error("Bulk update failed:", error);
            this.showToast("Failed to update requests.");
        }
    },

    renderQuickStats(filteredHolidays) {
        if (this.state.filters.status === 'all' && this.state.filters.leaveType === 'all' && this.state.filters.month === 'all' && this.state.filters.holidayRole === 'all' && this.elements.filters.search.value === '') {
            this.elements.filters.holidaysQuickStats.classList.add('hidden');
            return;
        }

        const employeeIds = new Set(filteredHolidays.map(h => h.employeeId));
        const totalDays = filteredHolidays.reduce((sum, h) => sum + this.getLeaveDuration(h.startDate, h.endDate), 0);
        
        this.elements.filters.holidaysQuickStats.classList.remove('hidden');
        this.elements.filters.holidaysQuickStats.innerHTML = `
            Displaying <strong>${filteredHolidays.length}</strong> holidays for <strong>${employeeIds.size}</strong> employees, totaling <strong>${totalDays}</strong> days.
        `;
    },

    renderAllowanceMeter(taken, total) {
        const percentage = total > 0 ? (taken / total) * 100 : 0;
        return `
            <div class="allowance-meter">
                <div class="allowance-meter-bar" style="width: ${percentage}%;"></div>
            </div>
        `;
    },

    renderCalendarPopover(holidays) {
        const popoverContent = holidays.map(h => {
            const employee = this.state.employees.find(e => e.id === h.employeeId);
            return `
                <div class="flex items-center gap-2">
                    <img src="${employee.picture || 'https://placehold.co/24x24/e2e8f0/64748b?text=A'}" class="w-6 h-6 rounded-full object-cover">
                    <span class="text-xs font-semibold">${employee.name}</span>
                </div>
            `;
        }).join('');
        return `<div class="calendar-popover card">${popoverContent}</div>`;
    },

    toggleEmployeeSelection(employeeId) {
        const index = this.state.selectedEmployees.indexOf(employeeId);
        if (index > -1) {
            this.state.selectedEmployees.splice(index, 1);
        } else {
            this.state.selectedEmployees.push(employeeId);
        }
        this.renderEmployeeSelectionList();
        this.renderSelectedEmployeeTags();
        this.checkHolidayCollision();
    },

    renderEmployeeSelectionList() {
        const searchTerm = this.elements.holidayFormInputs.employeeSearch.value.toLowerCase();
        const filteredEmployees = this.state.employees.filter(e => e.name.toLowerCase().includes(searchTerm));

        this.elements.holidayFormInputs.employeeList.innerHTML = filteredEmployees
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(e => `
            <div class="employee-select-item ${this.state.selectedEmployees.includes(e.id) ? 'selected' : ''}" data-id="${e.id}">
                <img class="h-8 w-8 rounded-full object-cover mr-3" src="${e.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                <span class="font-semibold">${e.name}</span>
            </div>
        `).join('');
    },

    renderSelectedEmployeeTags() {
        if (this.state.selectedEmployees.length > 0) {
            this.elements.holidayFormInputs.selectedTagsContainer.classList.remove('hidden');
            this.elements.holidayFormInputs.selectedTags.innerHTML = this.state.selectedEmployees.map(id => {
                const employeeName = this.getEmployeeName(id);
                return `<span class="employee-tag">${employeeName}<button type="button" class="employee-tag-remove" data-id="${id}">&times;</button></span>`;
            }).join('');
        } else {
            this.elements.holidayFormInputs.selectedTagsContainer.classList.add('hidden');
        }
    },

    togglePublicEmployeeSelection(employeeId) {
        if (this.state.selectedPublicEmployee === employeeId) {
            this.state.selectedPublicEmployee = null;
        } else {
            this.state.selectedPublicEmployee = employeeId;
        }
        this.renderPublicEmployeeSelectionList();
        this.renderSelectedPublicEmployeeTag();
    },

    renderPublicEmployeeSelectionList() {
        const searchTerm = this.elements.publicRequest.employeeSearch.value.toLowerCase();
        const filteredEmployees = this.state.publicEmployees.filter(e => e.name.toLowerCase().includes(searchTerm));

        this.elements.publicRequest.employeeList.innerHTML = filteredEmployees
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(e => `
            <div class="employee-select-item ${this.state.selectedPublicEmployee === e.id ? 'selected' : ''}" data-id="${e.id}">
                <img class="h-8 w-8 rounded-full object-cover mr-3" src="${e.picture || 'https://placehold.co/40x40/e2e8f0/64748b?text=A'}" alt="">
                <span class="font-semibold">${e.name}</span>
            </div>
        `).join('');
    },

    renderSelectedPublicEmployeeTag() {
        if (this.state.selectedPublicEmployee) {
            this.elements.publicRequest.selectedTagContainer.classList.remove('hidden');
            const employeeName = this.getEmployeeName(this.state.selectedPublicEmployee, this.state.publicEmployees);
            this.elements.publicRequest.selectedTag.innerHTML = `<span class="employee-tag">${employeeName}<button type="button" class="employee-tag-remove" data-id="${this.state.selectedPublicEmployee}">&times;</button></span>`;
        } else {
            this.elements.publicRequest.selectedTagContainer.classList.add('hidden');
        }
    }
};

App.init();

