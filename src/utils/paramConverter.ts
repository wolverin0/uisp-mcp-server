/**
 * Convert string parameters to their expected types
 * This is needed because Claude Desktop sends all parameters as strings
 */

export function convertParams(params: Record<string, any>, schema?: any): Record<string, any> {
  const converted: Record<string, any> = {};
  
  for (const [key, value] of Object.entries(params)) {
    // Skip null/undefined values
    if (value === null || value === undefined) {
      converted[key] = value;
      continue;
    }
    
    // Handle boolean conversion
    if (typeof value === 'string') {
      const lowerValue = value.toLowerCase();
      if (lowerValue === 'true') {
        converted[key] = true;
      } else if (lowerValue === 'false') {
        converted[key] = false;
      } else if (!isNaN(Number(value)) && value !== '') {
        // Try to convert to number if it's a valid number string
        converted[key] = Number(value);
      } else {
        // Keep as string
        converted[key] = value;
      }
    } else {
      // Keep original value if not string
      converted[key] = value;
    }
  }
  
  return converted;
}

/**
 * Smart parameter converter that uses field names to determine type
 */
export function smartConvertParams(params: Record<string, any>): Record<string, any> {
  const converted: Record<string, any> = {};
  
  // Define patterns for boolean fields
  const booleanPatterns = [
    /^is[A-Z]/,
    /^has[A-Z]/,
    /^include[A-Z]/,
    /^exclude[A-Z]/,
    /^enable[A-Z]/,
    /^disable[A-Z]/,
    /^with[A-Z]/,
    /^force$/i,
    /^active$/i,
    /^sequential$/i,
    /^continueOnError$/i,
    /^stopOnError$/i,
    /^validateOnly$/i,
    /^notifyClient$/i,
    /^notifyClients$/i,
    /^applyImmediately$/i,
    /^scanFirst$/i,
    /^keepCustomPricing$/i,
    /^prorateBilling$/i,
    /^autoConfigureQoS$/i,
    /^syncBandwidth$/i,
    /^createEndpoint$/i,
    /^sendReceipt$/i,
    /^applyToInvoicesAutomatically$/i,
    /^suspendAllServices$/i,
    /^unsuspendAllServices$/i,
    /^applyToAllDevices$/i,
    /^burstable$/i,
    // Consolidated tools boolean fields
    /^checkCrm$/i,
    /^checkNms$/i,
    /^acknowledged$/i,
    /^activeOnly$/i,
    /^lightweight$/i,
    /^dryRun$/i,
    /^sendNotification$/i,
    /^includeResolved$/i,
    /^includePayments$/i,
    /^applyAutomatically$/i,
    /^includeSubdomains$/i,
    /^allowExternalLinks$/i,
    /^onlyMainContent$/i,
    /^mobile$/i
  ];
  
  // Define patterns for number fields
  const numberPatterns = [
    /^limit$/i,
    /^offset$/i,
    /^amount$/i,
    /^duration$/i,
    /^timeout$/i,
    /^maxHops$/i,
    /^topN$/i,
    /^historyDays$/i,
    /^predictionDays$/i,
    /^forecastMonths$/i,
    /^minDuration$/i,
    /^totalBandwidth$/i,
    /^guaranteedBandwidth$/i,
    /^burstLimit$/i,
    /^channelWidth$/i,
    /Id$/i,
    /^clientId$/i,
    /^deviceId$/i,
    /^siteId$/i,
    /^serviceId$/i,
    /^paymentId$/i,
    /^invoiceId$/i,
    /^ticketId$/i,
    // Consolidated tools number fields
    /^daysOverdue$/i,
    /^minimumAmount$/i,
    /^newPlanId$/i,
    /^assignedUserId$/i,
    /^templateId$/i,
    /^port$/i
  ];
  
  for (const [key, value] of Object.entries(params)) {
    // Skip null/undefined values
    if (value === null || value === undefined) {
      converted[key] = value;
      continue;
    }
    
    // Only convert strings
    if (typeof value === 'string') {
      // Check if it should be boolean
      const shouldBeBoolean = booleanPatterns.some(pattern => pattern.test(key));
      if (shouldBeBoolean) {
        converted[key] = value.toLowerCase() === 'true';
        continue;
      }
      
      // Check if it should be number
      const shouldBeNumber = numberPatterns.some(pattern => pattern.test(key));
      if (shouldBeNumber && !isNaN(Number(value)) && value !== '') {
        converted[key] = Number(value);
        continue;
      }
      
      // Try to parse JSON for complex fields
      if (key === 'updates' || key === 'payments' || key === 'changes' || 
          key === 'operations' || key === 'rules' || key === 'endpointDetails' ||
          key === 'alertConfig' || key === 'testData' || key === 'criteria' ||
          key === 'notifications' || key === 'schedule' || key === 'provisioning' ||
          key === 'deviceSelection' || key === 'optimizations' || key === 'constraints' ||
          key === 'metrics' || key === 'tags' || key === 'attachments' || 
          key === 'customFields' || key === 'invoiceIds') {
        try {
          converted[key] = JSON.parse(value);
        } catch {
          // If parsing fails, keep as string
          converted[key] = value;
        }
        continue;
      }
      
      // Default: keep as string
      converted[key] = value;
    } else {
      // Keep original value if not string
      converted[key] = value;
    }
  }
  
  return converted;
}